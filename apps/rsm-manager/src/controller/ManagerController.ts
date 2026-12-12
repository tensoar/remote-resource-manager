import {Body, Controller, Get, Inject, Post, Query, Res} from "@nestjs/common";
import type {Response} from "express";
import { InjectUser } from "@rsm/shared-backend";
import { R, IHistoryQuery } from "@rsm/shared-all";
import type { MetricType } from "@rsm/shared-all";
import {Agent} from "../entity/Agent.js";
import {UserService} from "../service/UserService.js";
import {AgentService} from "../service/AgentService.js";
import {MonitorService} from "../service/MonitorService.js";
import {SettingService} from "../service/SettingService.js";
import {AgentPresenceService} from "../service/AgentPresenceService.js";

@Controller('/api/manager')
export class ManagerController {
    constructor(
        @Inject(UserService) private readonly userService: UserService,
        @Inject(AgentService) private readonly agentService: AgentService,
        @Inject(MonitorService) private readonly monitorService: MonitorService,
        @Inject(SettingService) private readonly settingService: SettingService,
        @Inject(AgentPresenceService) private readonly presenceService: AgentPresenceService,
    ) {
    }

    /** 获取 manager 设置 */
    @Get("/getSettings")
    async getSettings() {
        return R.ok(await this.settingService.getSettings());
    }

    /** 更新 manager 设置（目前仅 agent 注册有效期） */
    @Post("/updateSettings")
    async updateSettings(@Body() body: {agentValidityMinutes?: number}) {
        const minutes = Number(body?.agentValidityMinutes);
        if (!Number.isFinite(minutes) || minutes < 1 || minutes > 24 * 60) {
            return R.fail("agentValidityMinutes must be between 1 and 1440");
        }
        await this.settingService.setAgentValidityMinutes(minutes);
        // 立即按新有效期巡检一次，让超时 agent 尽快失效
        await this.presenceService.sweep();
        return R.ok(await this.settingService.getSettings());
    }

    @Get("/getAgents")
    async getAgents(@InjectUser("id") userId: number) {
        const agents = await this.agentService.getRep().find({where: {userId: userId}});
        await this.agentService.attachWebdavUsernames(agents);
        return R.ok(agents.map(agent => {
            const item = this.agentService.sanitize(agent);
            // Docker 配置在 agent 侧，这里从 agent 最近一次上报的快照中读取状态
            const docker = this.monitorService.getLatest(agent.id!)?.snapshot.docker;
            item.dockerStatus = !docker
                ? 'unknown'
                : !docker.enabled
                    ? 'disabled'
                    : !docker.installed
                        ? 'uninstalled'
                        : docker.connected ? 'connected' : 'disconnected';
            return item;
        }));
    }

    /**
     * 生成客户端凭据草稿（RSA 公钥 + uuid v4 令牌）。
     * 此时不写数据库；用户拷贝凭据并点击确认添加后才落库。
     */
    @Post("/generateAgentCredentials")
    async generateAgentCredentials() {
        const draft = this.agentService.createCredentialDraft();
        return R.ok({
            draftId: draft.draftId,
            publicKey: draft.publicKey,
            token: draft.token,
            expiresInSec: Math.floor((draft.expiresAt - Date.now()) / 1000),
        });
    }

    /** 确认添加客户端：消费凭据草稿并写入数据库 */
    @Post("/addAgent")
    async addAgent(
        @InjectUser("id") userId: number,
        @Body() body: Partial<Agent> & {draftId?: string; webdavPassword?: string},
    ) {
        const draft = this.agentService.consumeCredentialDraft(body?.draftId || '');
        if (!draft) {
            return R.fail('客户端凭据已失效，请重新生成');
        }
        if (!body.name?.trim() || !body.ip?.trim() || !body.port) {
            return R.fail('名称、IP 和端口不能为空');
        }
        try {
            const agent = await this.agentService.createAgent({
                userId,
                name: body.name.trim(),
                ip: body.ip.trim(),
                port: body.port,
                webdavUsername: body.webdavUsername,
                webdavPassword: body.webdavPassword,
                token: draft.token,
                publicKey: draft.publicKey,
                privateKey: draft.privateKey,
            });
            return R.ok(this.agentService.sanitize(agent));
        } catch (e: any) {
            return R.fail(e?.message || 'add agent failed');
        }
    }

    @Post("/updateAgent")
    async updateAgent(
        @InjectUser("id") userId: number,
        @Body() body: {id: number} & Partial<Agent> & {webdavPassword?: string},
    ) {
        const agent = await this.agentService.getRep().findOne({where: {id: body.id, userId}});
        if (!agent) return R.fail("Agent was not found");
        const updated = await this.agentService.updateAgent(body.id, body);
        return R.ok(updated ? this.agentService.sanitize(updated) : null);
    }

    @Post("/deleteAgent")
    async deleteAgent(@InjectUser("id") userId: number, @Body() body: {id: number}) {
        const agent = await this.agentService.getRep().findOne({where: {id: body.id, userId}});
        if (!agent) return R.fail("Agent was not found");
        await this.agentService.deleteAgent(body.id);
        return R.ok(true);
    }

    /** 清除指纹：下次注册时重新信任 agent，同时立即踢出（注册状态置为无效） */
    @Post("/clearAgentFingerprint")
    async clearAgentFingerprint(@InjectUser("id") userId: number, @Body() body: {id: number}) {
        const agent = await this.agentService.getRep().findOne({where: {id: body.id, userId}});
        if (!agent) return R.fail("Agent was not found");
        await this.agentService.clearFingerprint(body.id);
        this.presenceService.markUnregistered(body.id);
        return R.ok(true);
    }

    /** 踢出 agent：仅将注册状态置为无效，agent 会重新走注册流程 */
    @Post("/kickAgent")
    async kickAgent(@InjectUser("id") userId: number, @Body() body: {id: number}) {
        const agent = await this.agentService.getRep().findOne({where: {id: body.id, userId}});
        if (!agent) return R.fail("Agent was not found");
        await this.agentService.kickAgent(body.id);
        this.presenceService.markUnregistered(body.id);
        return R.ok(true);
    }

    /** 查询历史监控数据 */
    @Get("/queryHistory")
    async queryHistory(
        @Query('agentId') agentId: string,
        @Query('metric') metric: MetricType,
        @Query('start') start: string,
        @Query('end') end: string,
        @Res({passthrough: true}) res: Response,
    ) {
        // 历史曲线同样会定时重查，禁止 304 复用旧结果
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
        const q: IHistoryQuery = {
            agentId: parseInt(agentId, 10),
            metric,
            start: parseInt(start, 10),
            end: parseInt(end, 10),
        };
        if (!q.agentId || !q.metric || !q.start || !q.end) {
            return R.fail("agentId, metric, start, end are required");
        }
        try {
            return R.ok(await this.monitorService.queryHistory(q));
        } catch (e: any) {
            return R.fail(e?.message || 'query history failed');
        }
    }

    /** 获取 agent 最新缓存快照（前端实时展示，不实时请求 agent） */
    @Get("/getLatestSnapshot")
    async getLatestSnapshot(@Query('agentId') agentId: string, @Res({passthrough: true}) res: Response) {
        // 实时接口绝不允许 304：响应体相同时 Express 会按 ETag 返回 304，
        // 浏览器直接复用旧快照，曲线看起来就不刷新了。
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
        const id = parseInt(agentId, 10);
        if (!id) return R.fail("agentId is required");
        const latest = this.monitorService.getLatest(id);
        if (!latest) return R.fail("no cached snapshot for this agent");
        return R.ok(latest);
    }
}
