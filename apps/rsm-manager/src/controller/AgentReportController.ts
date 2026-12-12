import {Body, Controller, Headers, Inject, Logger, Post} from "@nestjs/common";
import {AgentHeaders, R} from "@rsm/shared-all";
import type {IAgentReport} from "@rsm/shared-all";
import {MonitorService} from "../service/MonitorService.js";
import {AgentService} from "../service/AgentService.js";
import {AgentPresenceService} from "../service/AgentPresenceService.js";

/** 同一原因的拒收日志最小间隔（毫秒），避免每秒刷屏 */
const REJECT_LOG_INTERVAL_MS = 30 * 1000;

/**
 * Agent 上报接收接口。
 * agent 主动定时将监控快照 POST 到这里，manager 缓存并落库。
 * 该接口不使用管理员 JWT，而是通过 x-agent-token 定位 agent；
 * 只有已完成注册（指纹校验通过）的 agent 才接受实时数据。
 */
@Controller('/api/agent')
export class AgentReportController {
    private readonly logger = new Logger("AgentReport");
    /** 拒收日志节流：reason -> 上次打印时间 */
    private readonly lastRejectLog = new Map<string, number>();

    constructor(
        @Inject(MonitorService) private readonly monitorService: MonitorService,
        @Inject(AgentService) private readonly agentService: AgentService,
        @Inject(AgentPresenceService) private readonly presenceService: AgentPresenceService,
    ) {
    }

    /** 拒收时打印日志（节流）。前端曲线不刷新时，靠这条日志判断上报是否被拒 */
    private logReject(reason: string) {
        const now = Date.now();
        const last = this.lastRejectLog.get(reason) || 0;
        if (now - last < REJECT_LOG_INTERVAL_MS) return;
        this.lastRejectLog.set(reason, now);
        this.logger.warn(`report rejected: ${reason}`);
    }

    @Post('/report')
    async report(@Body() body: IAgentReport, @Headers(AgentHeaders.token) token?: string) {
        if (!token) {
            this.logReject('缺少客户端令牌');
            return R.fail("缺少客户端令牌");
        }
        if (!body?.snapshot) {
            this.logReject('snapshot is required');
            return R.fail("snapshot is required");
        }
        const agent = await this.agentService.getRep().findOne({where: {token}});
        if (!agent) {
            this.logReject('客户端令牌无效');
            return R.fail("客户端令牌无效");
        }
        if (agent.disabled) {
            this.logReject(`agent=${agent.id} 已被禁用`);
            return R.fail("客户端已被禁用");
        }
        if (!agent.registered) {
            this.logReject(`agent=${agent.id} 尚未完成注册，拒绝实时数据上送`);
            return R.fail("客户端尚未完成注册，拒绝实时数据上送");
        }
        try {
            const agentId = await this.monitorService.ingestReport(body, agent);
            if (agentId === null) {
                this.logReject(`agent=${agent.id} ingest 被拒绝（已禁用或未注册）`);
                return R.fail("unknown or disabled agent");
            }
            // 只刷新内存中的通讯时间，注册有效期的落库由定时任务批量处理
            this.presenceService.touch(agent.id!);
            return R.ok({agentId});
        } catch (e: any) {
            this.logReject(`agent=${agent.id} report failed: ${e?.message || 'report failed'}`);
            return R.fail(e?.message || 'report failed');
        }
    }
}
