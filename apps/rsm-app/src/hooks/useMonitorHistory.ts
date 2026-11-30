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

const DAY_MS = 24 * 60 * 60 * 1000;
const MB = 1024 * 1024;
/** 实时快照轮询间隔，与 agent 默认 2 秒上送频率保持一致 */
const LIVE_POLL_MS = 2000;
/** 长窗口（分钟 / 三分钟粒度）下历史数据重新拉取间隔 */
const LONG_REFETCH_MS = 60 * 1000;

export interface WindowOption {
    label: string;
    ms: number;
}

/** beszel 风格固定时间窗口（窗口大小决定查询粒度） */
export const WINDOW_OPTIONS: WindowOption[] = [
    {label: '10Min', ms: 10 * 60 * 1000},
    {label: '30Min', ms: 30 * 60 * 1000},
    {label: '1小时', ms: 60 * 60 * 1000},
    {label: '1天', ms: DAY_MS},
    {label: '5天', ms: 5 * DAY_MS},
    {label: '7天', ms: 7 * DAY_MS},
    {label: '15天', ms: 15 * DAY_MS},
    {label: '1月', ms: 30 * DAY_MS},
];

/** 窗口跨度 -> 采样粒度，规则必须与 manager MonitorService.queryHistory 保持一致 */
export function granularityForWindow(windowMs: number): SampleGranularity {
    if (windowMs <= DAY_MS) return 'second';
    if (windowMs <= 7 * DAY_MS) return 'minute';
    return 'threeMinute';
}

export type ChartMetric = Extract<MetricType, 'cpu' | 'mem' | 'disk' | 'net'>;
const CHART_METRICS: ChartMetric[] = ['cpu', 'mem', 'disk', 'net'];
type HistoryMap = Record<ChartMetric, IHistoryResult | null>;

const emptyHistory = (): HistoryMap => ({cpu: null, mem: null, disk: null, net: null});

/**
 * 监控历史数据 hook。
 * 数据流：
 * 1. 首次加载 / 切换 agent / 切换窗口：按窗口大小调用 queryHistory 回填四类指标历史；
 * 2. 短窗口（≤1 天，秒级粒度）：每 2 秒轮询最新快照，把实时点拼接到同名系列尾部并裁剪出界点；
 * 3. 长窗口（分钟 / 三分钟粒度）：实时点粒度与历史不一致，不做拼接，改为每 60 秒重新拉取历史；
 * 4. latest 快照始终每 2 秒更新，驱动顶部概览卡片与 stale 标记，与窗口粒度无关。
 */
export function useMonitorHistory(agentId: number, windowMs: number) {
    const [latest, setLatest] = useState<ILatestSnapshot | null>(null);
    const [histories, setHistories] = useState<HistoryMap>(emptyHistory);
    const [loadingHistory, setLoadingHistory] = useState(false);
    const granularity = granularityForWindow(windowMs);

    // 定时器内读取最新值，避免闭包过期
    const granRef = useRef(granularity);
    granRef.current = granularity;
    const windowRef = useRef(windowMs);
    windowRef.current = windowMs;
    const agentRef = useRef(agentId);
    agentRef.current = agentId;

    /** 按当前窗口向 manager 拉取四类指标的历史数据 */
    const fetchHistory = useCallback(async () => {
        const end = Date.now();
        const start = end - windowRef.current;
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

    // 窗口 / agent 变化时按窗口回填历史
    useEffect(() => {
        fetchHistory();
    }, [fetchHistory, windowMs, agentId]);

    // 实时轮询：短窗口把快照点拼进历史系列；latest 始终更新
    useEffect(() => {
        let lastTs = 0;
        const tick = async () => {
            const res = await RestHub.getLatestSnapshot(agentId);
            if (!res.isOk() || !res.data) return;
            setLatest(res.data);
            const snap = res.data.snapshot;
            if (!snap || snap.ts <= lastTs) return;
            lastTs = snap.ts;
            if (granRef.current === 'second') {
                const cutoff = Date.now() - windowRef.current;
                setHistories(prev => appendSnapshot(prev, snap, cutoff));
            }
        };
        tick();
        const timer = setInterval(tick, LIVE_POLL_MS);
        return () => clearInterval(timer);
    }, [agentId]);

    // 长窗口定时重查（秒级窗口不需要，实时拼接即可）
    useEffect(() => {
        if (granularity === 'second') return;
        const timer = setInterval(fetchHistory, LONG_REFETCH_MS);
        return () => clearInterval(timer);
    }, [granularity, fetchHistory]);

    return {latest, histories, loadingHistory, granularity};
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
