import {Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit} from "@nestjs/common";
import {AgentHeaders, buildHttpBaseUrl, IAgentReport, IStaticInfo, ResponseCode} from "@rsm/shared-all";
import config from "../config/config.js";
import {SystemInfoService} from "./SystemInfoService.js";
import {AuthService} from "./AuthService.js";

/**
 * 主动上送服务。
 * agent 启动后定时采集本机监控快照（含静态信息），主动 POST 到 manager。
 * 替代 manager 定时拉取的模式：manager 只负责接收、缓存与落库。
 *
 * 调度方式：自调度（本次结束后再排下一次），而不是 setInterval + 重入保护。
 * 原因：setInterval 在单次采集耗时超过间隔时会把中间所有 tick 全部跳过，
 * 实际周期变成「采集耗时 + 一个间隔」——曾因此出现 60s+3s=63s 的刷新周期。
 */
@Injectable()
export class ReporterService implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger("ReporterService");
    private timer?: ReturnType<typeof setTimeout>;
    private reporting = false;
    private stopped = false;
    /** 上报间隔（毫秒） */
    private intervalMs = 3000;
    /** 连续上送失败次数，达到阈值后重新注册 */
    private consecutiveFailures = 0;
    private static readonly MAX_CONSECUTIVE_FAILURES = 5;
    /** 最近一次上送成功时间，用于检测实际周期是否被拉长 */
    private lastSuccessAt = 0;
    /** 累计成功次数 */
    private successCount = 0;

    constructor(
        @Inject(SystemInfoService) private readonly systemInfoService: SystemInfoService,
        @Inject(AuthService) private readonly authService: AuthService,
    ) {
    }

    private get managerUrl(): string {
        return buildHttpBaseUrl(config.manager.host, config.manager.port, config.manager.useHttps);
    }

    async onModuleInit() {
        // 静态信息（含 SMART）不在这里采集：注册成功后的首次上报时才采集并上送，
        // 之后由 SystemInfoService 每 30 分钟自动刷新一次。
        this.intervalMs = (config.manager.reportIntervalSec || 3) * 1000;
        // 延迟 2 秒启动，避免与 Nest 初始化阶段竞争
        this.schedule(2000);
        this.logger.log(`reporter started, interval=${this.intervalMs / 1000}s, target=${this.managerUrl}`);
    }

    onModuleDestroy() {
        this.stopped = true;
        if (this.timer) clearTimeout(this.timer);
    }

    /**
     * 排下一次上报。
     * delay = 间隔 - 本次耗时：采集快时周期保持恒定；采集慢时立即开始下一轮，
     * 实际周期等于采集耗时（而不是采集耗时 + 整个间隔）。
     */
    private schedule(delayMs: number) {
        if (this.stopped) return;
        this.timer = setTimeout(() => {
            void this.tick();
        }, Math.max(50, delayMs));
    }

    private async tick() {
        const started = Date.now();
        try {
            await this.report();
        } catch (e: any) {
            this.logger.warn(`report cycle failed: ${e?.message || e}`);
        } finally {
            const cost = Date.now() - started;
            if (cost > this.intervalMs) {
                this.logger.warn(
                    `单次采集+上送耗时 ${cost}ms，已超过上报间隔 ${this.intervalMs}ms，实际刷新周期会被拉长`,
                );
            }
            this.schedule(this.intervalMs - cost);
        }
    }

    /** 采集并上送一次（必须先完成认证注册）。返回本次是否上送成功 */
    async report(): Promise<boolean> {
        if (this.reporting) return false;
        this.reporting = true;
        try {
            // 未认证/未注册时不上送任何实时数据，每个周期尝试重新认证
            if (!await this.authService.ensureAuthenticated()) {
                this.logger.warn('尚未完成认证/注册，本次跳过上送');
                return false;
            }
            const snapshot = await this.systemInfoService.collectSnapshot();
            // 静态信息（含 SMART）：注册成功后首次采集，之后每 30 分钟自动刷新一次；
            // 已有缓存时后台刷新，不会拖长实时快照上报周期。
            let staticInfo: IStaticInfo | null = null;
            try {
                staticInfo = await this.systemInfoService.ensureStaticInfo();
            } catch {
                // 静态信息非必需，采集失败时本次不带，下个周期再试
                staticInfo = this.systemInfoService.getCachedStaticInfo();
            }
            const payload: IAgentReport = {
                snapshot,
                staticInfo: staticInfo ?? undefined,
            };
            return await this.send(payload);
        } catch (e: any) {
            this.logger.warn(`report failed: ${e?.message}`);
            return false;
        } finally {
            this.reporting = false;
        }
    }

    private async send(payload: IAgentReport): Promise<boolean> {
        try {
            const resp = await fetch(`${this.managerUrl}/api/agent/report`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    [AgentHeaders.token]: config.app.token,
                },
                body: JSON.stringify(payload),
                signal: AbortSignal.timeout(10_000),
            });
            let body: any = null;
            try {
                body = await resp.json();
            } catch {
                // ignore invalid json
            }
            if (!resp.ok || body?.code !== ResponseCode.OK) {
                this.onSendFailure(body?.msg || `http ${resp.status}`);
                return false;
            }
            this.onSendSuccess();
            return true;
        } catch (e: any) {
            // 上送失败不中断定时器，下个周期重试
            this.onSendFailure(e?.message || 'network error');
            return false;
        }
    }

    /** 上送成功：统计实际周期，偏离预期时告警 */
    private onSendSuccess() {
        const now = Date.now();
        if (this.lastSuccessAt) {
            const gap = now - this.lastSuccessAt;
            if (gap > this.intervalMs * 2) {
                this.logger.warn(
                    `上送间隔异常：距上次成功 ${gap}ms（期望约 ${this.intervalMs}ms），manager 侧快照会同步变慢`,
                );
            }
        }
        this.lastSuccessAt = now;
        this.consecutiveFailures = 0;
        this.successCount++;
        if (this.successCount % 30 === 0) {
            this.logger.log(`上送正常：累计成功 ${this.successCount} 次，间隔约 ${this.intervalMs}ms`);
        }
    }

    /** 统计连续失败次数，达到 5 次后重新走认证注册流程 */
    private onSendFailure(reason: string) {
        this.consecutiveFailures++;
        this.logger.warn(`send report failed (${this.consecutiveFailures}/${ReporterService.MAX_CONSECUTIVE_FAILURES}): ${reason}`);
        if (this.consecutiveFailures >= ReporterService.MAX_CONSECUTIVE_FAILURES) {
            this.consecutiveFailures = 0;
            this.logger.warn('continuous report failures reached 5, re-register with manager');
            this.authService.invalidate();
        }
    }
}
