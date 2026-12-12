import {Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit} from "@nestjs/common";
import {InjectRepository} from "@nestjs/typeorm";
import {Between, Repository} from "typeorm";
import {
    ICpuUsageInfo, IDockerServiceInfo, IDiskUsageInfo, IHistoryQuery, IHistoryResult,
    IMemUsageInfo, IMonitorSnapshot, INetworkUsageInfo, MetricType, SamplePoint,
    IAgentReport, ILatestSnapshot, IStaticInfo, SampleGranularity, SeriesName,
} from "@rsm/shared-all";
import {Agent} from "../entity/Agent.js";
import {MetricData} from "../entity/MetricData.js";
import config from "../config/config.js";
import {AgentService} from "./AgentService.js";

const DAY_MS = 24 * 60 * 60 * 1000;
/** 三分钟聚合窗口（毫秒） */
const THREE_MINUTE_MS = 3 * 60 * 1000;
/** 各粒度采样间隔（毫秒），用于历史查询返回的 intervalMs */
const SECOND_INTERVAL_MS = 2 * 1000;
const MINUTE_INTERVAL_MS = 60 * 1000;
/** 秒级数据保留（毫秒），默认 1 天 */
const SECOND_RETENTION_MS = (config.app.secondRetentionDays ?? 1) * DAY_MS;
/** 分钟级数据保留（毫秒），默认 7 天 */
const MINUTE_RETENTION_MS = (config.app.minuteRetentionDays ?? 7) * DAY_MS;
/** 三分钟级数据保留（毫秒），默认 30 天（1 个月） */
const THREE_MINUTE_RETENTION_MS = (config.app.threeMinuteRetentionDays ?? 30) * DAY_MS;
/** 最新快照缓存的有效时间（毫秒），超过视为 stale */
const LATEST_TTL_MS = 10 * 1000;
/** 上报间隔超过该值即告警（毫秒）：正常为 2~3 秒，超过 10 秒说明 agent 侧周期被拉长 */
const INGEST_GAP_WARN_MS = 10 * 1000;

/**
 * 监控数据接收、缓存、聚合服务。
 * 职责：
 * 1. 接收 agent 主动上送的快照（ingestReport），更新内存缓存 + 写入秒级数据表；
 * 2. 提供最新快照查询（getLatest），前端实时展示直接读缓存，不再实时请求 agent；
 * 3. 定期将秒级数据聚合成分钟级（取 1 分钟内的平均值）；
 * 4. 清理过期数据（秒级 1 天 / 分钟级 7 天 / 三分钟级 30 天）；
 * 5. 提供历史查询（≤1天秒级，≤7天分钟级，>7天三分钟级）。
 */
@Injectable()
export class MonitorService implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger("MonitorService");
    private aggregateTimer?: ReturnType<typeof setInterval>;
    private threeMinuteTimer?: ReturnType<typeof setInterval>;
    private cleanupTimer?: ReturnType<typeof setInterval>;

    /** 最新快照缓存：agentId -> { snapshot, staticInfo, receiveTs } */
    private readonly cache = new Map<number, {snapshot: IMonitorSnapshot; staticInfo: IStaticInfo | null; receiveTs: number}>();
    /** agentId -> 上一次收到上报的时间，用于检测上报周期是否被拉长 */
    private readonly lastIngestAt = new Map<number, number>();

    constructor(
        @InjectRepository(MetricData) private readonly metricRepo: Repository<MetricData>,
        @Inject(AgentService) private readonly agentService: AgentService,
    ) {
    }

    onModuleInit() {
        // 每分钟聚合一次分钟级数据
        setTimeout(() => {
            this.aggregateTimer = setInterval(() => this.aggregateMinute(), 60 * 1000);
        }, 3000);
        // 每分钟检查并聚合最近一个完整的 3 分钟窗口（幂等，已聚合则跳过）
        setTimeout(() => {
            this.threeMinuteTimer = setInterval(() => this.aggregateThreeMinute(), 60 * 1000);
        }, 3000);
        // 每小时清理一次过期数据
        setTimeout(() => {
            this.cleanupTimer = setInterval(() => this.cleanup(), 60 * 60 * 1000);
        }, 3000);
        this.logger.log('monitor ingest service started (agent 主动上送模式)');
    }

    onModuleDestroy() {
        if (this.aggregateTimer) clearInterval(this.aggregateTimer);
        if (this.threeMinuteTimer) clearInterval(this.threeMinuteTimer);
        if (this.cleanupTimer) clearInterval(this.cleanupTimer);
    }

    /**
     * 接收 agent 主动上送的快照。
     * agent 已通过令牌认证并在调用处校验注册状态，这里只做入库。
     * @returns agentId，agent 无效返回 null
     */
    async ingestReport(report: IAgentReport, agent: Agent): Promise<number | null> {
        if (!agent || agent.disabled || !agent.registered) {
            return null;
        }
        const agentId = agent.id!;
        const now = Date.now();
        this.cache.set(agentId, {
            snapshot: report.snapshot,
            staticInfo: report.staticInfo ?? null,
            receiveTs: now,
        });
        // 检测上报周期是否异常：前端曲线刷新频率直接取决于这里
        const prevIngest = this.lastIngestAt.get(agentId);
        this.lastIngestAt.set(agentId, now);
        if (prevIngest && now - prevIngest > INGEST_GAP_WARN_MS) {
            this.logger.warn(
                `agent=${agentId} 上报间隔异常：距上次 ${now - prevIngest}ms（正常 2~3 秒），前端快照会同步变慢`,
            );
        }
        // 落库（秒级历史）
        try {
            await this.persistSnapshot({...report.snapshot, agentId});
        } catch (e: any) {
            this.logger.warn(`persist snapshot failed: ${e?.message}`);
        }
        return agentId;
    }

    /** 获取 agent 的最新缓存快照（前端实时展示用） */
    getLatest(agentId: number): ILatestSnapshot | null {
        const cached = this.cache.get(agentId);
        if (!cached) return null;
        const stale = Date.now() - cached.receiveTs > LATEST_TTL_MS;
        return {
            agentId,
            ts: cached.snapshot.ts,
            stale,
            snapshot: cached.snapshot,
            staticInfo: cached.staticInfo ?? ({} as IStaticInfo),
        };
    }

    /** 持久化一个快照（秒级） */
    private async persistSnapshot(snap: IMonitorSnapshot) {
        const row = new MetricData();
        row.agentId = snap.agentId ?? 0;
        row.granularity = 'second';
        row.ts = snap.ts;
        row.cpuJson = JSON.stringify(snap.cpu);
        row.memJson = JSON.stringify(snap.mem);
        row.diskJson = JSON.stringify(snap.disk);
        row.netJson = JSON.stringify(snap.network);
        if (snap.docker) {
            row.dockerJson = JSON.stringify({
                stats: snap.docker.stats,
                containers: snap.containers ?? [],
            });
        }
        await this.metricRepo.save(row);
    }

    /** 将上一分钟的秒级数据聚合成分钟级（平均值） */
    async aggregateMinute() {
        const now = Date.now();
        const minuteStart = now - 60 * 1000;
        try {
            const agents = await this.agentService.getRep().find();
            for (const agent of agents) {
                await this.aggregateAgentMinute(agent.id!, minuteStart, now);
            }
        } catch (e: any) {
            this.logger.warn(`aggregate error: ${e?.message}`);
        }
    }

    private async aggregateAgentMinute(agentId: number, start: number, end: number) {
        // 直接在 SQL 层限定时间窗口，避免全表加载后内存过滤
        const windowRows = await this.metricRepo.find({
            where: {agentId, granularity: 'second', ts: Between(start, end)},
            order: {ts: 'ASC'},
        });
        if (windowRows.length === 0) return;

        const agg = new MetricData();
        agg.agentId = agentId;
        agg.granularity = 'minute';
        agg.ts = start; // 该分钟的起始时间戳
        agg.cpuJson = this.avgCpu(windowRows);
        agg.memJson = this.avgMem(windowRows);
        agg.diskJson = this.avgDisk(windowRows);
        agg.netJson = this.avgNet(windowRows);
        agg.dockerJson = this.avgDocker(windowRows);

        await this.metricRepo.save(agg);
    }

    /** 将最近一个完整 3 分钟窗口的分钟级数据再聚合成 3 分钟级（平均值，幂等） */
    async aggregateThreeMinute() {
        const now = Date.now();
        // 按 3 分钟边界对齐，只聚合已经完整结束的窗口
        const windowEnd = Math.floor(now / THREE_MINUTE_MS) * THREE_MINUTE_MS;
        const windowStart = windowEnd - THREE_MINUTE_MS;
        try {
            const agents = await this.agentService.getRep().find();
            for (const agent of agents) {
                await this.aggregateAgentThreeMinute(agent.id!, windowStart, windowEnd);
            }
        } catch (e: any) {
            this.logger.warn(`three-minute aggregate error: ${e?.message}`);
        }
    }

    private async aggregateAgentThreeMinute(agentId: number, start: number, end: number) {
        // 幂等：同一窗口只生成一条 3 分钟聚合记录
        const exists = await this.metricRepo.findOne({
            where: {agentId, granularity: 'threeMinute', ts: start},
        });
        if (exists) return;

        const windowRows = await this.metricRepo.find({
            where: {agentId, granularity: 'minute', ts: Between(start, end)},
            order: {ts: 'ASC'},
        });
        if (windowRows.length === 0) return;

        const agg = new MetricData();
        agg.agentId = agentId;
        agg.granularity = 'threeMinute';
        agg.ts = start; // 该 3 分钟窗口的起始时间戳
        agg.cpuJson = this.avgCpu(windowRows);
        agg.memJson = this.avgMem(windowRows);
        agg.diskJson = this.avgDisk(windowRows);
        agg.netJson = this.avgNet(windowRows);
        agg.dockerJson = this.avgDocker(windowRows);

        await this.metricRepo.save(agg);
    }

    private avgCpu(rows: MetricData[]): string | null {
        const samples = rows.filter(r => r.cpuJson).map(r => JSON.parse(r.cpuJson!) as ICpuUsageInfo);
        if (samples.length === 0) return null;
        const n = samples.length;
        const sum = (fn: (s: ICpuUsageInfo) => number) => samples.reduce((acc, s) => acc + fn(s), 0);
        const loadPerCore = samples[0].loadPerCore.map((_, i) =>
            samples.reduce((acc, s) => acc + (s.loadPerCore[i] ?? 0), 0) / n
        );
        return JSON.stringify({
            load: sum(s => s.load) / n,
            loadPerCore,
            loadUser: sum(s => s.loadUser) / n,
            loadSystem: sum(s => s.loadSystem) / n,
            loadIdle: sum(s => s.loadIdle) / n,
            loadNice: sum(s => s.loadNice ?? 0) / n,
            loadIrq: sum(s => s.loadIrq ?? 0) / n,
            currentSpeed: sum(s => s.currentSpeed) / n,
            temperature: sum(s => s.temperature) / n,
            loadAvg1: sum(s => s.loadAvg1 ?? 0) / n,
            loadAvg5: sum(s => s.loadAvg5 ?? 0) / n,
            loadAvg15: sum(s => s.loadAvg15 ?? 0) / n,
        });
    }

    private avgMem(rows: MetricData[]): string | null {
        const samples = rows.filter(r => r.memJson).map(r => JSON.parse(r.memJson!) as IMemUsageInfo);
        if (samples.length === 0) return null;
        const n = samples.length;
        const sum = (fn: (s: IMemUsageInfo) => number) => samples.reduce((acc, s) => acc + fn(s), 0);
        return JSON.stringify({
            total: samples[0].total,
            used: sum(s => s.used) / n,
            free: sum(s => s.free) / n,
            available: sum(s => s.available) / n,
            usagePercent: sum(s => s.usagePercent) / n,
            active: sum(s => s.active ?? 0) / n,
            buffcache: sum(s => s.buffcache ?? 0) / n,
            cached: sum(s => s.cached ?? 0) / n,
            buffers: sum(s => s.buffers ?? 0) / n,
            reclaimable: sum(s => s.reclaimable ?? 0) / n,
            swapTotal: samples[0].swapTotal,
            swapUsed: sum(s => s.swapUsed) / n,
            swapUsagePercent: sum(s => s.swapUsagePercent) / n,
        });
    }

    private avgDisk(rows: MetricData[]): string | null {
        const samples = rows.filter(r => r.diskJson).map(r => JSON.parse(r.diskJson!) as IDiskUsageInfo);
        if (samples.length === 0) return null;
        const n = samples.length;
        const sum = (fn: (s: IDiskUsageInfo) => number) => samples.reduce((acc, s) => acc + fn(s), 0);
        // 各物理磁盘 IO 平均值（保留设备维度，供历史曲线使用）
        const devices = Array.from(new Set(samples.flatMap(s => (s.perDisk ?? []).map(p => p.device))));
        const perDisk = devices.map(device => {
            const vals = samples
                .map(s => (s.perDisk ?? []).find(p => p.device === device))
                .filter((v): v is NonNullable<typeof v> => !!v);
            const m = vals.length || 1;
            return {
                device,
                readRate: vals.reduce((a, v) => a + v.readRate, 0) / m,
                writeRate: vals.reduce((a, v) => a + v.writeRate, 0) / m,
            };
        });
        return JSON.stringify({
            fsSize: samples[0].fsSize,
            ioReadSec: sum(s => s.ioReadSec) / n,
            ioWriteSec: sum(s => s.ioWriteSec) / n,
            perDisk,
        });
    }

    private avgNet(rows: MetricData[]): string | null {
        const samples = rows.filter(r => r.netJson).map(r => JSON.parse(r.netJson!) as INetworkUsageInfo[]);
        if (samples.length === 0) return null;
        // 按网卡聚合
        const first = samples[0];
        const ifaces = first.map(s => s.iface);
        return JSON.stringify(ifaces.map(iface => {
            const vals = samples.map(arr => arr.find(s => s.iface === iface));
            const valid = vals.filter(v => v) as INetworkUsageInfo[];
            const n = valid.length;
            return {
                iface,
                operstate: valid[0]?.operstate ?? '',
                rxSec: valid.reduce((a, v) => a + v.rxSec, 0) / n,
                txSec: valid.reduce((a, v) => a + v.txSec, 0) / n,
                rxBytes: valid[0]?.rxBytes ?? 0,
                txBytes: valid[0]?.txBytes ?? 0,
            };
        }));
    }

    private avgDocker(rows: MetricData[]): string | null {
        const samples = rows.filter(r => r.dockerJson).map(r => JSON.parse(r.dockerJson!) as {stats: IDockerServiceInfo['stats']; containers: any[]});
        if (samples.length === 0) return null;
        return JSON.stringify(samples[0]); // docker 概览与容器使用取最新一条即可
    }

    /** 清理过期数据：秒级 1 天 / 分钟级 7 天 / 三分钟级 30 天 */
    async cleanup() {
        const now = Date.now();
        const secondCutoff = now - SECOND_RETENTION_MS;
        const minuteCutoff = now - MINUTE_RETENTION_MS;
        const threeMinuteCutoff = now - THREE_MINUTE_RETENTION_MS;
        try {
            await this.metricRepo.createQueryBuilder()
                .delete()
                .where('granularity = :g AND ts < :t', {g: 'second', t: secondCutoff})
                .execute();
            await this.metricRepo.createQueryBuilder()
                .delete()
                .where('granularity = :g AND ts < :t', {g: 'minute', t: minuteCutoff})
                .execute();
            await this.metricRepo.createQueryBuilder()
                .delete()
                .where('granularity = :g AND ts < :t', {g: 'threeMinute', t: threeMinuteCutoff})
                .execute();
        } catch (e: any) {
            this.logger.warn(`cleanup error: ${e?.message}`);
        }
    }

    /**
     * 查询历史数据，按窗口跨度自动选择粒度：
     * - 跨度 ≤ 2 小时：second（2 秒级原始采样）
     * - 2 小时 < 跨度 ≤ 7 天：minute（1 分钟聚合）
     * - 跨度 > 7 天：threeMinute（3 分钟聚合）
     */
    async queryHistory(q: IHistoryQuery): Promise<IHistoryResult> {
        const rangeMs = q.end - q.start;
        let granularity: SampleGranularity;
        let intervalMs: number;
        // 秒级只在 2 小时以内使用：再长单次返回点数会超过 3600，前端多系列渲染会明显卡顿
        // （1 天窗口若用秒级，理论上是 43200 点）。规则须与前端 granularityForWindow 一致。
        if (rangeMs <= 2 * 60 * 60 * 1000) {
            granularity = 'second';
            intervalMs = SECOND_INTERVAL_MS;
        } else if (rangeMs <= 7 * DAY_MS) {
            granularity = 'minute';
            intervalMs = MINUTE_INTERVAL_MS;
        } else {
            granularity = 'threeMinute';
            intervalMs = THREE_MINUTE_MS;
        }

        // SQL 层直接限定查询窗口，避免把该粒度的全量数据载入内存
        const windowRows = await this.metricRepo.find({
            where: {agentId: q.agentId, granularity, ts: Between(q.start, q.end)},
            order: {ts: 'ASC'},
        });

        const series: IHistoryResult['series'] = [];
        const MB = 1024 * 1024;

        switch (q.metric) {
            case 'cpu': {
                const samples = windowRows.filter(r => r.cpuJson).map(r => ({ts: r.ts, v: JSON.parse(r.cpuJson!) as ICpuUsageInfo}));
                if (samples.length === 0) break;
                series.push({name: SeriesName.cpu.load, points: samples.map(s => ({ts: s.ts, value: s.v.load}))});
                // 负载分解
                series.push({name: SeriesName.cpu.user, points: samples.map(s => ({ts: s.ts, value: s.v.loadUser}))});
                series.push({name: SeriesName.cpu.system, points: samples.map(s => ({ts: s.ts, value: s.v.loadSystem}))});
                series.push({name: SeriesName.cpu.idle, points: samples.map(s => ({ts: s.ts, value: s.v.loadIdle}))});
                series.push({name: SeriesName.cpu.nice, points: samples.map(s => ({ts: s.ts, value: s.v.loadNice ?? 0}))});
                series.push({name: SeriesName.cpu.irq, points: samples.map(s => ({ts: s.ts, value: s.v.loadIrq ?? 0}))});
                // 每核心
                const coreCount = samples[0].v.loadPerCore.length;
                for (let i = 0; i < coreCount; i++) {
                    series.push({name: SeriesName.cpu.core(i), points: samples.map(s => ({ts: s.ts, value: s.v.loadPerCore[i] ?? 0}))});
                }
                series.push({name: SeriesName.cpu.temperature, points: samples.map(s => ({ts: s.ts, value: s.v.temperature}))});
                // 系统负载（1/5/15 分钟）
                series.push({name: SeriesName.cpu.loadAvg1, points: samples.map(s => ({ts: s.ts, value: s.v.loadAvg1 ?? 0}))});
                series.push({name: SeriesName.cpu.loadAvg5, points: samples.map(s => ({ts: s.ts, value: s.v.loadAvg5 ?? 0}))});
                series.push({name: SeriesName.cpu.loadAvg15, points: samples.map(s => ({ts: s.ts, value: s.v.loadAvg15 ?? 0}))});
                break;
            }
            case 'mem': {
                const samples = windowRows.filter(r => r.memJson).map(r => ({ts: r.ts, v: JSON.parse(r.memJson!) as IMemUsageInfo}));
                if (samples.length === 0) break;
                // 百分比序列
                series.push({name: SeriesName.mem.usagePercent, points: samples.map(s => ({ts: s.ts, value: s.v.usagePercent}))});
                series.push({name: SeriesName.mem.swapPercent, points: samples.map(s => ({ts: s.ts, value: s.v.swapUsagePercent}))});
                // 容量序列（MB）
                series.push({name: SeriesName.mem.active, points: samples.map(s => ({ts: s.ts, value: s.v.active / MB}))});
                series.push({name: SeriesName.mem.buffcache, points: samples.map(s => ({ts: s.ts, value: s.v.buffcache / MB}))});
                series.push({name: SeriesName.mem.available, points: samples.map(s => ({ts: s.ts, value: s.v.available / MB}))});
                series.push({name: SeriesName.mem.swapUsed, points: samples.map(s => ({ts: s.ts, value: s.v.swapUsed / MB}))});
                break;
            }
            case 'disk': {
                const samples = windowRows.filter(r => r.diskJson).map(r => ({ts: r.ts, v: JSON.parse(r.diskJson!) as IDiskUsageInfo}));
                if (samples.length === 0) break;
                // 各挂载点使用率（%）
                const fsList = samples[0].v.fsSize.map(f => f.mount);
                for (const fs of fsList) {
                    series.push({
                        name: SeriesName.disk.fs(fs),
                        points: samples.map(s => {
                            const f = s.v.fsSize.find(x => x.mount === fs);
                            return {ts: s.ts, value: f?.use ?? 0};
                        }),
                    });
                }
                // IO 速率（MB/s）
                series.push({name: SeriesName.disk.readRate, points: samples.map(s => ({ts: s.ts, value: s.v.ioReadSec / MB}))});
                series.push({name: SeriesName.disk.writeRate, points: samples.map(s => ({ts: s.ts, value: s.v.ioWriteSec / MB}))});
                // 各物理磁盘 IO 速率（MB/s）
                const diskDevices = Array.from(new Set(samples.flatMap(s => (s.v.perDisk ?? []).map(p => p.device))));
                for (const device of diskDevices) {
                    series.push({
                        name: SeriesName.disk.perDiskRead(device),
                        points: samples.map(s => {
                            const p = (s.v.perDisk ?? []).find(x => x.device === device);
                            return {ts: s.ts, value: (p?.readRate ?? 0) / MB};
                        }),
                    });
                    series.push({
                        name: SeriesName.disk.perDiskWrite(device),
                        points: samples.map(s => {
                            const p = (s.v.perDisk ?? []).find(x => x.device === device);
                            return {ts: s.ts, value: (p?.writeRate ?? 0) / MB};
                        }),
                    });
                }
                break;
            }
            case 'net': {
                const samples = windowRows.filter(r => r.netJson).map(r => ({ts: r.ts, v: JSON.parse(r.netJson!) as INetworkUsageInfo[]}));
                if (samples.length === 0) break;
                const ifaces = samples[0].v.map(s => s.iface);
                for (const iface of ifaces) {
                    series.push({
                        name: SeriesName.net.rx(iface),
                        points: samples.map(s => ({ts: s.ts, value: (s.v.find(x => x.iface === iface)?.rxSec ?? 0) / 1024})),
                    });
                    series.push({
                        name: SeriesName.net.tx(iface),
                        points: samples.map(s => ({ts: s.ts, value: (s.v.find(x => x.iface === iface)?.txSec ?? 0) / 1024})),
                    });
                }
                break;
            }
            case 'docker': {
                const samples = windowRows.filter(r => r.dockerJson).map(r => ({ts: r.ts, v: JSON.parse(r.dockerJson!) as {stats: IDockerServiceInfo['stats']; containers: any[]}}));
                if (samples.length === 0) break;
                series.push({name: SeriesName.docker.containers, points: samples.map(s => ({ts: s.ts, value: s.v.stats.containers}))});
                series.push({name: SeriesName.docker.running, points: samples.map(s => ({ts: s.ts, value: s.v.stats.containersRunning}))});
                break;
            }
        }

        return {
            metric: q.metric,
            granularity,
            intervalMs,
            series,
        };
    }
}
