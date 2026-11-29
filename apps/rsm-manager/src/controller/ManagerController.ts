import {Body, Controller, Get, Inject, Post, Query} from "@nestjs/common";
import { InjectUser } from "@rsm/shared-backend";
import { R, IHistoryQuery } from "@rsm/shared-all";
import type { MetricType } from "@rsm/shared-all";
import {Agent} from "../entity/Agent.js";
import {UserService} from "../service/UserService.js";
import {AgentService} from "../service/AgentService.js";
import {MonitorService} from "../service/MonitorService.js";

@Controller('/api/manager')
export class ManagerController {
    constructor(
        @Inject(UserService) private readonly userService: UserService,
        @Inject(AgentService) private readonly agentService: AgentService,
        @Inject(MonitorService) private readonly monitorService: MonitorService,
    ) {
    }

    @Get("/getAgents")
    async getAgents(@InjectUser("id") userId: number) {
        return R.ok(await this.agentService.getRep().find({where: {userId: userId}}));
    }

    @Post("/addAgent")
    async addAgent(@InjectUser("id") userId: number, @Body() body: Partial<Agent>) {
        body.userId = userId;
        try {
            const agent = await this.agentService.createAgent(body);
            return R.ok(agent);
        } catch (e: any) {
            return R.fail(e?.message || 'add agent failed');
        }
    }

    @Post("/updateAgent")
    async updateAgent(@InjectUser("id") userId: number, @Body() body: {id: number} & Partial<Agent>) {
        const agent = await this.agentService.getRep().findOne({where: {id: body.id, userId}});
        if (!agent) return R.fail("Agent was not found");
        const updated = await this.agentService.updateAgent(body.id, body);
        return R.ok(updated);
    }

    @Post("/deleteAgent")
    async deleteAgent(@InjectUser("id") userId: number, @Body() body: {id: number}) {
        const agent = await this.agentService.getRep().findOne({where: {id: body.id, userId}});
        if (!agent) return R.fail("Agent was not found");
        await this.agentService.deleteAgent(body.id);
        return R.ok(true);
    }

    /** 查询历史监控数据 */
    @Get("/queryHistory")
    async queryHistory(
        @Query('agentId') agentId: string,
        @Query('metric') metric: MetricType,
        @Query('start') start: string,
        @Query('end') end: string,
    ) {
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
    async getLatestSnapshot(@Query('agentId') agentId: string) {
        const id = parseInt(agentId, 10);
        if (!id) return R.fail("agentId is required");
        const latest = this.monitorService.getLatest(id);
        if (!latest) return R.fail("no cached snapshot for this agent");
        return R.ok(latest);
    }
}