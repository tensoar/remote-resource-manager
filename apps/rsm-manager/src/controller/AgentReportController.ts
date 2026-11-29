import {Body, Controller, Inject, Post} from "@nestjs/common";
import {R} from "@rsm/shared-all";
import type {IAgentReport} from "@rsm/shared-all";
import {MonitorService} from "../service/MonitorService.js";

/**
 * Agent 上报接收接口。
 * agent 主动定时将监控快照 POST 到这里，manager 缓存并落库。
 * 注意：此接口面向 agent（非前端用户），不走 /agent 代理，也不依赖用户鉴权。
 */
@Controller('/api/agent')
export class AgentReportController {
    constructor(@Inject(MonitorService) private readonly monitorService: MonitorService) {
    }

    @Post('/report')
    async report(@Body() body: IAgentReport) {
        if (!body?.agentKey || !body?.snapshot) {
            return R.fail("agentKey and snapshot are required");
        }
        try {
            const agentId = await this.monitorService.ingestReport(body);
            if (agentId === null) {
                return R.fail("unknown or disabled agent");
            }
            return R.ok({agentId});
        } catch (e: any) {
            return R.fail(e?.message || 'report failed');
        }
    }
}
