import {useCallback, useEffect, useRef, useState} from "react";
import {
    IHistoryResult,
    ILatestSnapshot,
    IMonitorSnapshot,
    MetricType,
    SampleGranularity,
    SeriesName,
} from "@rsm/shared-all";
import {RestHub} from "@/rest";

export const DAY_MS = 24 * 60 * 60 * 1000;
const MB = 1024 * 1024;
/** 实时快照轮询间隔，与 agent 默认 2 秒上送频率保持一致 */
const LIVE_POLL_MS = 2000;
/** 长窗口（分钟 / 三分钟粒度）下历史数据重新拉取间隔 */
const LONG_REFETCH_MS = 60 * 1000;
/** 最长可查询跨度，与 manager 三分钟级数据保留时长（30 天）保持一致 */
export const MAX_STORAGE_MS = 30 * DAY_MS;

export interface WindowOption {
    label: string;
    ms: number;
    /** 自定义时间范围选项：不固定窗口，由用户手动选择起止时间 */
    custom?: boolean;
}

/** beszel 风格固定时间窗口（窗口大小决定查询粒度），末项为手动选定时间 */
export const WINDOW_OPTIONS: WindowOption[] = [
    {label: '10分', ms: 10 * 60 * 1000},
    {label: '30分', ms: 30 * 60 * 1000},
    {label: '1小时', ms: 60 * 60 * 1000},
    {label: '12小时', ms: 12 * 60 * 60 * 1000},
    {label: '1天', ms: DAY_MS},
    {label: '7天', ms: 7 * DAY_MS},
    {label: '15天', ms: 15 * DAY_MS},
    {label: '30天', ms: 30 * DAY_MS},
    {label: '选定时间', ms: DAY_MS, custom: true},
];

/** 自定义查询区间（毫秒时间戳） */
export interface TimeRange {
    start: number;
    end: number;
}

/** 窗口跨度 -> 采样粒度，规则必须与 manager MonitorService.queryHistory 保持一致 */
export function granularityForWindow(windowMs: number): SampleGranularity {
    // 秒级只在 2 小时以内使用：再长单次返回点数会超过 3600，
    // 十几个系列叠加后渲染会明显卡顿（1 天窗口秒级理论上是 43200 点）
    if (windowMs <= 2 * 60 * 60 * 1000) return 'second';
    if (windowMs <= 7 * DAY_MS) return 'minute';
    return 'threeMinute';
}

/**
 * 各粒度下「实时点」的追加间隔。
 * 历史数据是按粒度聚合的，实时点必须同粒度追加，否则曲线末端会突然变密、
 * 且点数随时间无限增长。窗口越大，数据本身越粗，刷新间隔也应相应变长。
 */
const LIVE_APPEND_MS: Record<SampleGranularity, number> = {
    second: 2000,
    minute: 60 * 1000,
    threeMinute: 3 * 60 * 1000,
};

export type ChartMetric = Extract<MetricType, 'cpu' | 'mem' | 'disk' | 'net'>;
const CHART_METRICS: ChartMetric[] = ['cpu', 'mem', 'disk', 'net'];
type HistoryMap = Record<ChartMetric, IHistoryResult | null>;

const emptyHistory = (): HistoryMap => ({cpu: null, mem: null, disk: null, net: null});

/**
 * 监控历史数据 hook。
 * 数据流：
 * 1. 首次加载 / 切换 agent / 切换窗口 / 应用自定义区间：调用 queryHistory 回填四类指标历史；
 * 2. 实时轮询每 2 秒拉一次最新快照，驱动顶部数字卡片与 stale 标记；
 * 3. 历史曲线按「当前粒度」节流追加实时点：秒级 2s、分钟级 60s、三分钟级 180s，
 *    保证追加粒度与历史数据一致，避免曲线末端变密、点数无界增长；
 * 4. 长窗口（分钟 / 三分钟粒度）额外每 60 秒重新拉一次历史，修正聚合延迟；
 * 5. 自定义区间（固定起止）：只查询一次，不拼接实时点，也不定时重查。
 */
export function useMonitorHistory(agentId: number, windowMs: number, range?: TimeRange | null) {
    const [latest, setLatest] = useState<ILatestSnapshot | null>(null);
    const [histories, setHistories] = useState<HistoryMap>(emptyHistory);
    const [loadingHistory, setLoadingHistory] = useState(false);
    const rangeStart = range?.start ?? null;
    const rangeEnd = range?.end ?? null;
    // 粒度按实际查询跨度判定，自定义区间与固定窗口共用同一套规则
    const span = rangeStart != null && rangeEnd != null ? Math.max(0, rangeEnd - rangeStart) : windowMs;
    const granularity = granularityForWindow(span);

    // 定时器内读取最新值，避免闭包过期
    const granRef = useRef(granularity);
    granRef.current = granularity;
    const windowRef = useRef(windowMs);
    windowRef.current = windowMs;
    const rangeRef = useRef<TimeRange | null>(range ?? null);
    rangeRef.current = range ?? null;
    const agentRef = useRef(agentId);
    agentRef.current = agentId;

    /** 按当前窗口 / 自定义区间向 manager 拉取四类指标的历史数据 */
    const fetchHistory = useCallback(async () => {
        const end = rangeRef.current?.end ?? Date.now();
        const start = rangeRef.current?.start ?? end - windowRef.current;
        setLoadingHistory(true);
        try {
            const results = await Promise.all(
                CHART_METRICS.map(metric =>
                    RestHub.queryHistory({agentId: agentRef.current, metric, start, end}),
                ),
            );
            setHistories(() => {
                const next = emptyHistory();
                results.forEach((r, i) => {
                    if (r.isOk() && r.data) next[CHART_METRICS[i]] = r.data;
                });
                return next;
            });
        } finally {
            setLoadingHistory(false);
        }
    }, []);

    // 窗口 / agent / 自定义区间变化时回填历史
    useEffect(() => {
        fetchHistory();
    }, [fetchHistory, windowMs, agentId, rangeStart, rangeEnd]);

    // 实时轮询：按当前粒度把快照点拼进历史系列；latest 始终每 2 秒更新
    useEffect(() => {
        let lastSnapTs = 0;
        let lastAppendTs = 0;
        const tick = async () => {
            const res = await RestHub.getLatestSnapshot(agentId);
            if (!res.isOk() || !res.data) return;
            setLatest(res.data);
            const snap = res.data.snapshot;
            if (!snap || snap.ts <= lastSnapTs) return;
            lastSnapTs = snap.ts;
            // 自定义区间查询的是固定历史，不再把实时点拼接到区间末尾
            if (rangeRef.current) return;
            // 按粒度节流：秒级 2s、分钟级 60s、三分钟级 180s
            const appendGap = LIVE_APPEND_MS[granRef.current] ?? LIVE_POLL_MS;
            if (snap.ts - lastAppendTs < appendGap) return;
            lastAppendTs = snap.ts;
            const cutoff = Date.now() - windowRef.current;
            setHistories(prev => appendSnapshot(prev, snap, cutoff));
        };
        tick();
        const timer = setInterval(tick, LIVE_POLL_MS);
        return () => clearInterval(timer);
    }, [agentId]);

    // 长窗口定时重查（秒级窗口不需要，实时拼接即可；自定义固定区间只查一次）
    useEffect(() => {
        if (granularity === 'second' || rangeRef.current) return;
        const timer = setInterval(fetchHistory, LONG_REFETCH_MS);
        return () => clearInterval(timer);
    }, [granularity, rangeStart, rangeEnd, fetchHistory]);

    /** 立即拉取一次最新快照（手动刷新 SMART 后用于等待 manager 缓存更新） */
    const refreshLatest = useCallback(async (): Promise<ILatestSnapshot | null> => {
        const res = await RestHub.getLatestSnapshot(agentRef.current);
        if (!res.isOk() || !res.data) return null;
        setLatest(res.data);
        return res.data;
    }, []);

    return {latest, histories, loadingHistory, granularity, refreshLatest, lastUpdateTs: latest?.ts ?? null};
}

// ===================== 实时快照 -> 历史系列拼接 =====================

/** 在系列尾部追加一个点，同时裁掉早于 cutoff 的点；同一快照时间戳不重复追加 */
function mapSeries(
    result: IHistoryResult,
    ts: number,
    cutoff: number,
    valueOf: (name: string) => number | undefined,
): IHistoryResult {
    return {
        ...result,
        series: result.series.map(s => {
            const points = s.points.filter(p => p.ts >= cutoff);
            const v = valueOf(s.name);
            if (v === undefined) return {...s, points};
            const last = points[points.length - 1];
            if (last && last.ts >= ts) return {...s, points};
            return {...s, points: [...points, {ts, value: v}]};
        }),
    };
}

function appendSnapshot(prev: HistoryMap, snap: IMonitorSnapshot, cutoff: number): HistoryMap {
    const next: HistoryMap = {...prev};
    if (prev.cpu) next.cpu = mapSeries(prev.cpu, snap.ts, cutoff, n => cpuValue(n, snap));
    if (prev.mem) next.mem = mapSeries(prev.mem, snap.ts, cutoff, n => memValue(n, snap));
    if (prev.disk) next.disk = mapSeries(prev.disk, snap.ts, cutoff, n => diskValue(n, snap));
    if (prev.net) next.net = mapSeries(prev.net, snap.ts, cutoff, n => netValue(n, snap));
    return next;
}

function cpuValue(name: string, snap: IMonitorSnapshot): number | undefined {
    const c = snap.cpu;
    switch (name) {
        case SeriesName.cpu.load: return c.load;
        case SeriesName.cpu.user: return c.loadUser;
        case SeriesName.cpu.system: return c.loadSystem;
        case SeriesName.cpu.idle: return c.loadIdle;
        case SeriesName.cpu.nice: return c.loadNice ?? 0;
        case SeriesName.cpu.irq: return c.loadIrq ?? 0;
        case SeriesName.cpu.temperature: return c.temperature ?? 0;
        case SeriesName.cpu.loadAvg1: return c.loadAvg1 ?? 0;
        case SeriesName.cpu.loadAvg5: return c.loadAvg5 ?? 0;
        case SeriesName.cpu.loadAvg15: return c.loadAvg15 ?? 0;
        default: {
            // 核心0、核心1 ...
            if (name.startsWith('核心')) {
                const i = Number(name.slice(2));
                return Number.isFinite(i) ? (c.loadPerCore[i] ?? 0) : undefined;
            }
            return undefined;
        }
    }
}

function memValue(name: string, snap: IMonitorSnapshot): number | undefined {
    const m = snap.mem;
    switch (name) {
        case SeriesName.mem.usagePercent: return m.usagePercent;
        case SeriesName.mem.swapPercent: return m.swapUsagePercent;
        case SeriesName.mem.active: return m.active / MB;
        case SeriesName.mem.buffcache: return m.buffcache / MB;
        case SeriesName.mem.available: return m.available / MB;
        case SeriesName.mem.swapUsed: return m.swapUsed / MB;
        default: return undefined;
    }
}

function diskValue(name: string, snap: IMonitorSnapshot): number | undefined {
    const d = snap.disk;
    if (name === SeriesName.disk.readRate) return d.ioReadSec / MB;
    if (name === SeriesName.disk.writeRate) return d.ioWriteSec / MB;
    // 物理磁盘 <设备> 读取 / 写入
    if (name.endsWith(' 读取') || name.endsWith(' 写入')) {
        const isRead = name.endsWith(' 读取');
        const device = name.slice(0, -3);
        const p = (d.perDisk ?? []).find(x => x.device === device);
        if (p) return (isRead ? p.readRate : p.writeRate) / MB;
        return undefined;
    }
    // 磁盘 <挂载点>
    if (name.startsWith('磁盘 ')) {
        const mount = name.slice(3);
        return d.fsSize.find(f => f.mount === mount)?.use ?? 0;
    }
    return undefined;
}

function netValue(name: string, snap: IMonitorSnapshot): number | undefined {
    // 系列名形如 "eth0 接收" / "eth0 发送"，后缀为空格 + 两个汉字（共 3 个字符）
    if (name.endsWith(' 接收')) {
        const iface = name.slice(0, -3);
        const stat = snap.network.find(x => x.iface === iface);
        return stat ? stat.rxSec / 1024 : undefined;
    }
    if (name.endsWith(' 发送')) {
        const iface = name.slice(0, -3);
        const stat = snap.network.find(x => x.iface === iface);
        return stat ? stat.txSec / 1024 : undefined;
    }
    return undefined;
}
