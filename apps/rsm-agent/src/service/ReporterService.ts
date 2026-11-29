import {Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit} from "@nestjs/common";
import {IAgentReport, IStaticInfo} from "@rsm/shared-all";
import config from "../config/config.js";
import {SystemInfoService} from "./SystemInfoService.js";

/**
 * 主动上送服务。
 * agent 启动后定时采集本机监控快照（含静态信息），主动 POST 到 manager。
 * 替代 manager 定时拉取的模式：manager 只负责接收、缓存与落库。
 */
@Injectable()
export class ReporterService implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger("ReporterService");
    private timer?: ReturnType<typeof setInterval>;
    private staticInfo: IStaticInfo | null = null;
    private reporting = false;

    constructor(@Inject(SystemInfoService) private readonly systemInfoService: SystemInfoService) {
    }

    private get managerUrl(): string {
        const proto = config.manager.useHttps ? 'https' : 'http';
        return `${proto}://${config.manager.host}:${config.manager.port}`;
    }

    async onModuleInit() {
        // 采集一次静态信息（启动时）
        try {
            this.staticInfo = await this.systemInfoService.collectStaticInfo();
            this.logger.log('static info collected');
        } catch (e: any) {
            this.logger.warn(`collect static info failed: ${e?.message}`);
        }

        const intervalSec = config.manager.reportIntervalSec || 3;
        // 延迟 2 秒启动，避免与 Nest 初始化阶段竞争
        setTimeout(() => {
            this.timer = setInterval(() => this.report(), intervalSec * 1000);
            this.report();
        }, 2000);
        this.logger.log(`reporter started, interval=${intervalSec}s, target=${this.managerUrl}`);
    }

    onModuleDestroy() {
        if (this.timer) clearInterval(this.timer);
    }

    /** 采集并上送一次 */
    async report() {
        if (this.reporting) return;
        this.reporting = true;
        try {
            const snapshot = await this.systemInfoService.collectSnapshot();
            // 静态信息缺失时补采
            if (!this.staticInfo) {
                try {
                    this.staticInfo = await this.systemInfoService.collectStaticInfo();
                } catch (e) {
                    // 静态信息非必需
                }
            }
            const payload: IAgentReport = {
                agentKey: config.app.publicKey,
                snapshot,
                staticInfo: this.staticInfo!,
            };
            await this.send(payload);
        } catch (e: any) {
            this.logger.warn(`report failed: ${e?.message}`);
        } finally {
            this.reporting = false;
        }
    }

    private async send(payload: IAgentReport) {
        try {
            const resp = await fetch(`${this.managerUrl}/api/agent/report`, {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify(payload),
                signal: AbortSignal.timeout(10_000),
            });
            if (!resp.ok) {
                throw new Error(`manager responded ${resp.status}`);
            }
        } catch (e: any) {
            // 上送失败不中断定时器，下个周期重试；静默降级避免日志刷屏
            this.logger.debug(`send report failed: ${e?.message}`);
        }
    }
}
