import {Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit} from "@nestjs/common";
import {InjectRepository} from "@nestjs/typeorm";
import {LessThanOrEqual, Repository} from "typeorm";
import {
    ICpuUsageInfo, IDockerServiceInfo, IDiskUsageInfo, IHistoryQuery, IHistoryResult,
    IMemUsageInfo, IMonitorSnapshot, INetworkUsageInfo, MetricType, SamplePoint,
    IAgentReport, ILatestSnapshot, IStaticInfo,
} from "@rsm/shared-all";
import {Agent} from "../entity/Agent.js";
import {MetricData} from "../entity/MetricData.js";
import config from "../config/config.js";
import {AgentService} from "./AgentService.js";
/** 秒级数据保留（毫秒） */
const SECOND_RETENTION_MS = 24 * 60 * 60 * 1000;
/** 分钟级数据保留（毫秒） */
const MINUTE_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
/** 最新快照缓存的有效时间（毫秒），超过视为 stale */
const LATEST_TTL_MS = 10 * 1000;

/**
 * 监控数据接收、缓存、聚合服务。
 * 职责：
 * 1. 接收 agent 主动上送的快照（ingestReport），更新内存缓存 + 写入秒级数据表；
 * 2. 提供最新快照查询（getLatest），前端实时展示直接读缓存，不再实时请求 agent；
 * 3. 定期将秒级数据聚合成分钟级（取 1 分钟内的平均值）；
 * 4. 清理过期数据；
 * 5. 提供历史查询（<1天秒级，>=1天分钟级）。
 */
@Injectable()
export class MonitorService implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger("MonitorService");
    private aggregateTimer?: ReturnType<typeof setInterval>;
    private cleanupTimer?: ReturnType<typeof setInterval>;

    /** 最新快照缓存：agentId -> { snapshot, staticInfo, receiveTs } */
    private readonly cache = new Map<number, {snapshot: IMonitorSnapshot; staticInfo: IStaticInfo | null; receiveTs: number}>();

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
        // 每小时清理一次过期数据
        setTimeout(() => {
            this.cleanupTimer = setInterval(() => this.cleanup(), 60 * 60 * 1000);
        }, 3000);
        this.logger.log('monitor ingest service started (agent 主动上送模式)');
    }

    onModuleDestroy() {
        if (this.aggregateTimer) clearInterval(this.aggregateTimer);
        if (this.cleanupTimer) clearInterval(this.cleanupTimer);
    }

    /**
     * 接收 agent 主动上送的快照。
     * 按 agentKey（= Agent.publicKey）匹配已注册的 agent，更新缓存并落库。
     * @returns 匹配到的 agentId，匹配失败返回 null
     */
    async ingestReport(report: IAgentReport): Promise<number | null> {
        const agent = await this.agentService.getRep().findOne({where: {publicKey: report.agentKey}});
        if (!agent || agent.disabled) {
            return null;
        }
        const agentId = agent.id!;
        this.cache.set(agentId, {
            snapshot: report.snapshot,
            staticInfo: report.staticInfo ?? null,
            receiveTs: Date.now(),
        });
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
        const rows = await this.metricRepo.find({
            where: {agentId, granularity: 'second', ts: LessThanOrEqual(end) as any},
            order: {ts: 'ASC'},
        });
        // 筛选本分钟窗口内
        const windowRows = rows.filter(r => r.ts >= start && r.ts < end);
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
            currentSpeed: sum(s => s.currentSpeed) / n,
            temperature: sum(s => s.temperature) / n,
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
        return JSON.stringify({
            fsSize: samples[0].fsSize,
            ioReadSec: sum(s => s.ioReadSec) / n,
            ioWriteSec: sum(s => s.ioWriteSec) / n,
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

    /** 清理过期数据 */
    async cleanup() {
        const now = Date.now();
        const secondCutoff = now - SECOND_RETENTION_MS;
        const minuteCutoff = now - MINUTE_RETENTION_MS;
        try {
            await this.metricRepo.createQueryBuilder()
                .delete()
                .where('granularity = :g AND ts < :t', {g: 'second', t: secondCutoff})
                .execute();
            await this.metricRepo.createQueryBuilder()
                .delete()
                .where('granularity = :g AND ts < :t', {g: 'minute', t: minuteCutoff})
                .execute();
        } catch (e: any) {
            this.logger.warn(`cleanup error: ${e?.message}`);
        }
    }

    /** 查询历史数据（自动选择秒级/分钟级粒度） */
    async queryHistory(q: IHistoryQuery): Promise<IHistoryResult> {
        const rangeMs = q.end - q.start;
        const isSecondLevel = rangeMs < SECOND_RETENTION_MS; // < 1 天 -> 秒级
        const granularity = isSecondLevel ? 'second' : 'minute';

        const rows = await this.metricRepo.find({
            where: {agentId: q.agentId, granularity},
            order: {ts: 'ASC'},
        });
        const windowRows = rows.filter(r => r.ts >= q.start && r.ts <= q.end);

        const series: IHistoryResult['series'] = [];
        const intervalMs = isSecondLevel ? (config.app.collectIntervalSec || 3) * 1000 : 60 * 1000;

        switch (q.metric) {
            case 'cpu': {
                const samples = windowRows.filter(r => r.cpuJson).map(r => ({ts: r.ts, v: JSON.parse(r.cpuJson!) as ICpuUsageInfo}));
                if (samples.length === 0) break;
                series.push({name: '整体使用率', points: samples.map(s => ({ts: s.ts, value: s.v.load}))});
                const coreCount = samples[0].v.loadPerCore.length;
                for (let i = 0; i < coreCount; i++) {
                    series.push({name: `核心${i}`, points: samples.map(s => ({ts: s.ts, value: s.v.loadPerCore[i] ?? 0}))});
                }
                series.push({name: '温度', points: samples.map(s => ({ts: s.ts, value: s.v.temperature}))});
                break;
            }
            case 'mem': {
                const samples = windowRows.filter(r => r.memJson).map(r => ({ts: r.ts, v: JSON.parse(r.memJson!) as IMemUsageInfo}));
                if (samples.length === 0) break;
                series.push({name: '内存使用率', points: samples.map(s => ({ts: s.ts, value: s.v.usagePercent}))});
                series.push({name: '交换分区使用率', points: samples.map(s => ({ts: s.ts, value: s.v.swapUsagePercent}))});
                break;
            }
            case 'disk': {
                const samples = windowRows.filter(r => r.diskJson).map(r => ({ts: r.ts, v: JSON.parse(r.diskJson!) as IDiskUsageInfo}));
                if (samples.length === 0) break;
                const fsList = samples[0].v.fsSize.map(f => f.mount);
                for (const fs of fsList) {
                    series.push({
                        name: `磁盘 ${fs}`,
                        points: samples.map(s => {
                            const f = s.v.fsSize.find(x => x.mount === fs);
                            return {ts: s.ts, value: f?.use ?? 0};
                        }),
                    });
                }
                series.push({name: '读速率(MB/s)', points: samples.map(s => ({ts: s.ts, value: s.v.ioReadSec / 1024 / 1024}))});
                series.push({name: '写速率(MB/s)', points: samples.map(s => ({ts: s.ts, value: s.v.ioWriteSec / 1024 / 1024}))});
                break;
            }
            case 'net': {
                const samples = windowRows.filter(r => r.netJson).map(r => ({ts: r.ts, v: JSON.parse(r.netJson!) as INetworkUsageInfo[]}));
                if (samples.length === 0) break;
                const ifaces = samples[0].v.map(s => s.iface);
                for (const iface of ifaces) {
                    series.push({
                        name: `${iface} 接收`,
                        points: samples.map(s => ({ts: s.ts, value: (s.v.find(x => x.iface === iface)?.rxSec ?? 0) / 1024})),
                    });
                    series.push({
                        name: `${iface} 发送`,
                        points: samples.map(s => ({ts: s.ts, value: (s.v.find(x => x.iface === iface)?.txSec ?? 0) / 1024})),
                    });
                }
                break;
            }
            case 'docker': {
                const samples = windowRows.filter(r => r.dockerJson).map(r => ({ts: r.ts, v: JSON.parse(r.dockerJson!) as {stats: IDockerServiceInfo['stats']; containers: any[]}}));
                if (samples.length === 0) break;
                series.push({name: '容器总数', points: samples.map(s => ({ts: s.ts, value: s.v.stats.containers}))});
                series.push({name: '运行中', points: samples.map(s => ({ts: s.ts, value: s.v.stats.containersRunning}))});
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
