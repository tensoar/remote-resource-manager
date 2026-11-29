import React, {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {Pressable, ScrollView, useWindowDimensions, View} from "react-native";
import {Card, Separator, Typography} from "heroui-native";
import {RestHub} from "@/rest";
import {
    IDockerContainerInfo, IDockerServiceInfo, IDiskUsageInfo, IMemUsageInfo,
    ILatestSnapshot, INetworkUsageInfo, IStaticInfo, SampleIntervalSec,
    ICpuUsageInfo,
} from "@rsm/shared-all";
import LineChart, {ChartSeries} from "@/components/LineChart";
import {
    Activity, Box, Calendar, CircuitBoard, Container, Cpu, Factory, FileText,
    Gauge, HardDrive, Info, Layers, Link, MemoryStick, Microchip, Monitor,
    Network, Pause, Play, Server, Square, Tag, Terminal, Thermometer,
} from "lucide-react-native";

const REFRESH_OPTIONS: {label: string; sec: SampleIntervalSec}[] = [
    {label: '2s', sec: 2},
    {label: '3s', sec: 3},
    {label: '5s', sec: 5},
    {label: '10s', sec: 10},
    {label: '15s', sec: 15},
    {label: '30s', sec: 30},
    {label: '1min', sec: 60},
];

const MAX_POINTS = 120;

const PALETTE = ['#3b82f6', '#ef4444', '#22c55e', '#f59e0b', '#8b5cf6', '#06b6d4', '#ec4899', '#84cc16', '#f97316', '#14b8a6', '#6366f1', '#d946ef'];

type TabKey = 'basic' | 'core' | 'io' | 'docker';

function fmtBytes(bytes: number): string {
    if (bytes >= 1024 * 1024 * 1024) return (bytes / 1024 / 1024 / 1024).toFixed(2) + ' GB';
    if (bytes >= 1024 * 1024) return (bytes / 1024 / 1024).toFixed(1) + ' MB';
    if (bytes >= 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return bytes.toFixed(0) + ' B';
}

function fmtRate(bytesPerSec: number): string {
    if (bytesPerSec >= 1024 * 1024) return (bytesPerSec / 1024 / 1024).toFixed(1) + ' MB/s';
    if (bytesPerSec >= 1024) return (bytesPerSec / 1024).toFixed(1) + ' KB/s';
    return bytesPerSec.toFixed(0) + ' B/s';
}

interface CpuSample { ts: number; load: number; loadUser: number; loadSystem: number; loadIdle: number; loadNice: number; loadIrq: number; loadPerCore: number[]; }
interface MemSample { ts: number; usagePercent: number; used: number; buffcache: number; available: number; swapUsed: number; active: number; }
interface NetSample { ts: number; rx: number; tx: number; }
interface DiskSample { ts: number; read: number; write: number; }

interface Props {
    agentId: number;
}

export default function MonitorPanel({agentId}: Props) {
    const {width} = useWindowDimensions();
    const twoColumn = width >= 900;

    const [refreshSec, setRefreshSec] = useState<SampleIntervalSec>(3);
    const [latest, setLatest] = useState<ILatestSnapshot | null>(null);
    const [tab, setTab] = useState<TabKey>('core');

    const [cpuHistory, setCpuHistory] = useState<CpuSample[]>([]);
    const [memHistory, setMemHistory] = useState<MemSample[]>([]);
    const [netHistory, setNetHistory] = useState<Record<string, NetSample[]>>({});
    const [diskHistory, setDiskHistory] = useState<DiskSample[]>([]);

    const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

    const accumulate = useCallback((snap: NonNullable<ILatestSnapshot['snapshot']>) => {
        const ts = snap.ts;
        setCpuHistory(prev => [...prev.slice(-(MAX_POINTS - 1)), {
            ts, load: snap.cpu.load, loadUser: snap.cpu.loadUser, loadSystem: snap.cpu.loadSystem,
            loadIdle: snap.cpu.loadIdle, loadNice: snap.cpu.loadNice, loadIrq: snap.cpu.loadIrq,
            loadPerCore: snap.cpu.loadPerCore,
        }]);
        setMemHistory(prev => [...prev.slice(-(MAX_POINTS - 1)), {
            ts, usagePercent: snap.mem.usagePercent, used: snap.mem.used, buffcache: snap.mem.buffcache,
            available: snap.mem.available, swapUsed: snap.mem.swapUsed, active: snap.mem.active,
        }]);
        setDiskHistory(prev => [...prev.slice(-(MAX_POINTS - 1)), {ts, read: snap.disk.ioReadSec, write: snap.disk.ioWriteSec}]);
        setNetHistory(prev => {
            const next: Record<string, NetSample[]> = {...prev};
            for (const s of snap.network) {
                // 仅跳过明确断开的网卡（Windows 上 operstate 常为 unknown，不应误过滤）
                if (s.operstate === 'down' || s.operstate === 'notpresent') continue;
                const arr = next[s.iface] ?? [];
                next[s.iface] = [...arr.slice(-(MAX_POINTS - 1)), {ts, rx: s.rxSec, tx: s.txSec}];
            }
            return next;
        });
    }, []);

    const load = useCallback(async () => {
        const res = await RestHub.getLatestSnapshot(agentId);
        if (res.isOk() && res.data) {
            setLatest(res.data);
            if (res.data.snapshot) accumulate(res.data.snapshot);
        }
    }, [agentId, accumulate]);

    useEffect(() => {
        load();
        if (timerRef.current) clearInterval(timerRef.current);
        timerRef.current = setInterval(load, refreshSec * 1000);
        return () => {
            if (timerRef.current) clearInterval(timerRef.current);
        };
    }, [agentId, refreshSec, load]);

    const snapshot = latest?.snapshot;
    const staticInfo = latest?.staticInfo;

    return (
        <ScrollView className="flex-1 w-full" showsVerticalScrollIndicator={false}>
            {/* 概览指标卡 */}
            {snapshot && <OverviewCards cpu={snapshot.cpu} mem={snapshot.mem} net={snapshot.network} docker={snapshot.docker} />}

            {/* 页签 + 刷新频率（同一行，融合排布） */}
            <View className="flex flex-row items-center justify-between flex-wrap gap-2 mt-4 mb-1">
                <TabBar tab={tab} onChange={setTab} />
                <View className="flex flex-row items-center gap-2">
                    {latest?.stale && (
                        <Typography className="text-[11px] text-amber-500">数据可能已过期</Typography>
                    )}
                    <RefreshSegmented value={refreshSec} onChange={setRefreshSec} />
                </View>
            </View>

            {/* 标签内容 */}
            {tab === 'basic' && <BasicTab staticInfo={staticInfo} twoColumn={twoColumn} />}
            {tab === 'core' && (
                <CoreTab
                    cpu={snapshot?.cpu} mem={snapshot?.mem}
                    staticInfo={staticInfo}
                    cpuHistory={cpuHistory} memHistory={memHistory}
                    twoColumn={twoColumn}
                />
            )}
            {tab === 'io' && (
                <IoTab
                    disk={snapshot?.disk} net={snapshot?.network} staticInfo={staticInfo}
                    diskHistory={diskHistory} netHistory={netHistory}
                    twoColumn={twoColumn}
                />
            )}
            {tab === 'docker' && <DockerTab docker={snapshot?.docker} containers={snapshot?.containers} twoColumn={twoColumn} />}
        </ScrollView>
    );
}

// ===================== 刷新频率（紧凑分段控件） =====================
function RefreshSegmented({value, onChange}: {value: SampleIntervalSec; onChange: (v: SampleIntervalSec) => void}) {
    return (
        <View className="flex flex-row items-center gap-0.5 bg-gray-100 rounded-lg px-1 py-0.5">
            {REFRESH_OPTIONS.map(opt => {
                const active = value === opt.sec;
                return (
                    <Pressable
                        key={opt.sec}
                        onPress={() => onChange(opt.sec)}
                        className={`px-2 py-1 rounded-md ${active ? 'bg-white' : ''}`}
                        style={active ? {shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 2, shadowOffset: {width: 0, height: 1}} : undefined}
                    >
                        <Typography className={`text-[11px] ${active ? 'text-blue-600 font-semibold' : 'text-gray-500'}`}>
                            {opt.label}
                        </Typography>
                    </Pressable>
                );
            })}
        </View>
    );
}

// ===================== 概览卡片 =====================
function OverviewCards({cpu, mem, net, docker}: {cpu?: ICpuUsageInfo; mem?: IMemUsageInfo; net?: INetworkUsageInfo[]; docker?: IDockerServiceInfo}) {
    const totalRx = net?.reduce((a, s) => a + s.rxSec, 0) ?? 0;
    const totalTx = net?.reduce((a, s) => a + s.txSec, 0) ?? 0;
    return (
        <View className="flex flex-row flex-wrap gap-3 w-full mt-2">
            <MetricCard icon={<Cpu size={16} color="#3b82f6" />} title="CPU" main={cpu ? `${cpu.load.toFixed(1)}%` : '-'} sub={cpu ? `${cpu.loadPerCore.length} 核` : ''} color="#3b82f6" />
            <MetricCard icon={<MemoryStick size={16} color="#22c55e" />} title="内存" main={mem ? `${mem.usagePercent.toFixed(1)}%` : '-'} sub={mem ? `${fmtBytes(mem.used)} / ${fmtBytes(mem.total)}` : ''} color="#22c55e" />
            <MetricCard icon={<Network size={16} color="#f59e0b" />} title="网络" main={net ? fmtRate(totalRx) : '-'} sub={net ? `↓${fmtRate(totalRx)} ↑${fmtRate(totalTx)}` : ''} color="#f59e0b" />
            <MetricCard icon={<Container size={16} color="#8b5cf6" />} title="Docker" main={docker?.connected ? `${docker.stats.containersRunning}/${docker.stats.containers}` : (docker?.enabled ? '未连接' : '未启用')} sub={docker?.connected ? `镜像 ${docker.stats.images}` : ''} color="#8b5cf6" />
        </View>
    );
}

function MetricCard({icon, title, main, sub, color}: {icon: React.ReactNode; title: string; main: string; sub: string; color: string}) {
    return (
        <Card className="flex-1 min-w-[140px] gap-0.5 p-3" style={{borderRadius: 12}}>
            <View className="flex flex-row items-center gap-1.5">
                <View style={{backgroundColor: color + '18', borderRadius: 6, padding: 4}}>{icon}</View>
                <Typography className="text-[12px] font-medium text-gray-500">{title}</Typography>
            </View>
            <Typography className="text-lg font-bold text-gray-900">{main}</Typography>
            <Typography className="text-[10px] text-gray-400">{sub}</Typography>
        </Card>
    );
}

// ===================== 页签栏（下划线风格） =====================
function TabBar({tab, onChange}: {tab: TabKey; onChange: (t: TabKey) => void}) {
    const tabs: {key: TabKey; label: string}[] = [
        {key: 'basic', label: '基础'},
        {key: 'core', label: '核心'},
        {key: 'io', label: 'I/O'},
        {key: 'docker', label: 'Docker'},
    ];
    return (
        <View className="flex flex-row items-center gap-5">
            {tabs.map(t => {
                const active = tab === t.key;
                return (
                    <Pressable
                        key={t.key}
                        onPress={() => onChange(t.key)}
                        className="flex-row items-center pb-1.5"
                        style={{borderBottomWidth: 2, borderBottomColor: active ? '#2563eb' : 'transparent'}}
                    >
                        <Typography className={`text-[13px] ${active ? 'text-blue-600 font-semibold' : 'text-gray-500'}`}>
                            {t.label}
                        </Typography>
                    </Pressable>
                );
            })}
        </View>
    );
}

// ===================== 基础标签（静态信息） =====================
function BasicTab({staticInfo, twoColumn}: {staticInfo?: IStaticInfo; twoColumn: boolean}) {
    if (!staticInfo) {
        return <View className="py-8 items-center"><Typography className="text-sm text-gray-400">暂无静态信息</Typography></View>;
    }
    const {os, cpu, mem, disk, hardware} = staticInfo;
    return (
        <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 12}}>
            <InfoCard icon={<Monitor size={18} color="#3b82f6" />} color="#3b82f6" title="操作系统" subtitle={`${os.distro} ${os.release}`} items={[
                {k: '架构', v: os.arch},
                {k: '内核', v: os.kernel},
                {k: '主机名', v: os.hostname},
            ]} twoColumn={twoColumn} />
            <InfoCard icon={<Cpu size={18} color="#8b5cf6" />} color="#8b5cf6" title="CPU" subtitle={cpu.brand} items={[
                {k: '厂商', v: cpu.manufacturer},
                {k: '物理核 / 逻辑核', v: `${cpu.physicalCores} / ${cpu.cores}`},
                {k: '频率范围', v: `${cpu.speedMin} - ${cpu.speedMax} GHz`},
            ]} twoColumn={twoColumn} />
            <InfoCard icon={<CircuitBoard size={18} color="#22c55e" />} color="#22c55e" title="主板" subtitle={hardware.baseboard?.model || '-'} items={[
                {k: '厂商', v: hardware.baseboard?.manufacturer || '-'},
                {k: '版本', v: hardware.baseboard?.version || '-'},
                {k: '序列号', v: hardware.baseboard?.serial || '-'},
            ]} twoColumn={twoColumn} />
            <InfoCard icon={<Microchip size={18} color="#f59e0b" />} color="#f59e0b" title="BIOS" subtitle={hardware.bios?.vendor || '-'} items={[
                {k: '版本', v: hardware.bios?.version || '-'},
                {k: '发布日期', v: hardware.bios?.releaseDate || '-'},
            ]} twoColumn={twoColumn} />
            <InfoCard icon={<MemoryStick size={18} color="#06b6d4" />} color="#06b6d4" title="内存条" subtitle={`${mem?.length ?? 0} 条`} items={(mem ?? []).flatMap((m, i) => ([
                {k: `插槽 ${i + 1}`, v: `${m.manufacturer || ''} ${m.type || ''}`.trim() || '-'},
                {k: `容量 ${i + 1}`, v: `${fmtBytes(m.size)}${m.clockSpeed ? ' · ' + m.clockSpeed + 'MHz' : ''}`},
            ]))} twoColumn={twoColumn} />
            <InfoCard icon={<HardDrive size={18} color="#ec4899" />} color="#ec4899" title="磁盘" subtitle={`${disk?.layout?.length ?? 0} 块`} items={(disk?.layout ?? []).flatMap((d, i) => ([
                {k: `磁盘 ${i + 1}`, v: d.name || d.device || '-'},
                {k: `容量 ${i + 1}`, v: `${fmtBytes(d.size)} · ${d.type}`},
            ]))} twoColumn={twoColumn} />
            <InfoCard icon={<Server size={18} color="#6366f1" />} color="#6366f1" title="机型" subtitle={hardware.system?.manufacturer || '-'} items={[
                {k: '型号', v: hardware.system?.model || '-'},
                {k: '序列号', v: hardware.system?.serial || '-'},
                {k: '虚拟化', v: hardware.system?.virtual ? '是' : '否'},
            ]} twoColumn={twoColumn} />
        </View>
    );
}

/** 根据 label 语义返回对应的小图标 */
function labelIcon(label: string) {
    const l = label.toLowerCase();
    const c = '#cbd5e1';
    const S = 12;
    if (l.includes('架构') || l.includes('arch')) return <Cpu size={S} color={c} />;
    if (l.includes('内核') || l.includes('kernel')) return <Terminal size={S} color={c} />;
    if (l.includes('主机')) return <Server size={S} color={c} />;
    if (l.includes('厂商')) return <Factory size={S} color={c} />;
    if (l.includes('序列号')) return <Tag size={S} color={c} />;
    if (l.includes('版本')) return <FileText size={S} color={c} />;
    if (l.includes('日期')) return <Calendar size={S} color={c} />;
    if (l.includes('频率')) return <Gauge size={S} color={c} />;
    if (l.includes('温度')) return <Thermometer size={S} color={c} />;
    if (l.includes('核')) return <Cpu size={S} color={c} />;
    if (l.includes('内存') || l.includes('缓存')) return <MemoryStick size={S} color={c} />;
    if (l.includes('插槽')) return <MemoryStick size={S} color={c} />;
    if (l.includes('磁盘') || l.includes('swap') || l.includes('容量')) return <HardDrive size={S} color={c} />;
    if (l.includes('型号')) return <Box size={S} color={c} />;
    if (l.includes('虚拟化')) return <Monitor size={S} color={c} />;
    if (l.includes('使用率')) return <Activity size={S} color={c} />;
    if (l.includes('连接') || l.includes('网络')) return <Network size={S} color={c} />;
    if (l.includes('端点')) return <Link size={S} color={c} />;
    if (l.includes('容器')) return <Container size={S} color={c} />;
    if (l.includes('运行中')) return <Play size={S} color={c} />;
    if (l.includes('暂停')) return <Pause size={S} color={c} />;
    if (l.includes('停止')) return <Square size={S} color={c} />;
    if (l.includes('镜像')) return <Layers size={S} color={c} />;
    if (l.includes('状态')) return <Activity size={S} color={c} />;
    return <Info size={S} color={c} />;
}

/** 静态信息明细行高（固定，保证所有卡片行对齐） */
const INFO_ROW_H = 25;
/** 明细区可见行数 */
const INFO_VISIBLE_ROWS = 3;

function InfoCard({icon, color, title, subtitle, items, twoColumn}: {
    icon: React.ReactNode; color: string; title: string; subtitle: string;
    items: {k: string; v: string}[]; twoColumn: boolean;
}) {
    const [scrollY, setScrollY] = useState(0);
    const [contentH, setContentH] = useState(0);
    const [viewH, setViewH] = useState(0);

    const listH = INFO_ROW_H * INFO_VISIBLE_ROWS;
    const overflow = contentH > viewH + 2;
    const thumbH = overflow ? Math.max(28, viewH * (viewH / contentH)) : viewH;
    const thumbY = overflow ? (scrollY / Math.max(1, contentH - viewH)) * (viewH - thumbH) : 0;

    return (
        <View style={{width: twoColumn ? '48.5%' : '100%'}}>
            <Card className="gap-2 p-4" style={{borderRadius: 12}}>
                <View className="flex flex-row items-center gap-2.5">
                    <View style={{width: 34, height: 34, borderRadius: 9, backgroundColor: color + '18', alignItems: 'center', justifyContent: 'center'}}>
                        {icon}
                    </View>
                    <View className="flex-1">
                        <Typography className="text-[13px] font-semibold text-gray-800">{title}</Typography>
                        <Typography className="text-[11px] text-gray-400" numberOfLines={1}>{subtitle}</Typography>
                    </View>
                </View>

                {/* 固定高度的明细区，超出可滚动 */}
                <View style={{height: listH, marginTop: 2}}>
                    <ScrollView
                        showsVerticalScrollIndicator={false}
                        scrollEventThrottle={16}
                        onScroll={e => setScrollY(e.nativeEvent.contentOffset.y)}
                        onContentSizeChange={(_, h) => setContentH(h)}
                        onLayout={e => setViewH(e.nativeEvent.layout.height)}
                        style={{marginRight: overflow ? 8 : 0}}
                    >
                        {items.map((it, i) => (
                            <View
                                key={it.k}
                                className={`flex flex-row items-center justify-between ${i < items.length - 1 ? 'border-b border-gray-100' : ''}`}
                                style={{height: INFO_ROW_H}}
                            >
                                <View className="flex flex-row items-center gap-1.5" style={{flex: 1}}>
                                    {labelIcon(it.k)}
                                    <Typography className="text-[11px] text-gray-400" numberOfLines={1}>{it.k}</Typography>
                                </View>
                                <Typography className="text-[12px] font-medium text-gray-700 ml-2 flex-1 text-right" numberOfLines={1}>
                                    {it.v}
                                </Typography>
                            </View>
                        ))}
                    </ScrollView>

                    {/* 自绘滚动条（风格统一） */}
                    {overflow && (
                        <View
                            pointerEvents="none"
                            style={{position: 'absolute', right: 0, top: 0, width: 4, height: viewH, borderRadius: 2, backgroundColor: '#eef1f5'}}
                        >
                            <View style={{position: 'absolute', top: thumbY, width: 4, height: thumbH, borderRadius: 2, backgroundColor: '#c3cad4'}} />
                        </View>
                    )}
                </View>
            </Card>
        </View>
    );
}

// ===================== 核心标签（CPU + 内存） =====================
function CoreTab({cpu, mem, staticInfo, cpuHistory, memHistory, twoColumn}: {
    cpu?: ICpuUsageInfo; mem?: IMemUsageInfo; staticInfo?: IStaticInfo;
    cpuHistory: CpuSample[]; memHistory: MemSample[]; twoColumn: boolean;
}) {
    const cpuTotalSeries: ChartSeries[] = useMemo(() => [
        {name: '总使用率', color: PALETTE[0], points: cpuHistory.map(p => ({ts: p.ts, value: p.load}))},
    ], [cpuHistory]);

    const cpuBreakdownSeries: ChartSeries[] = useMemo(() => [
        {name: '用户态', color: PALETTE[0], points: cpuHistory.map(p => ({ts: p.ts, value: p.loadUser}))},
        {name: '系统态', color: PALETTE[3], points: cpuHistory.map(p => ({ts: p.ts, value: p.loadSystem}))},
        {name: '空闲', color: PALETTE[2], points: cpuHistory.map(p => ({ts: p.ts, value: p.loadIdle}))},
        {name: 'Nice', color: PALETTE[4], points: cpuHistory.map(p => ({ts: p.ts, value: p.loadNice}))},
        {name: '中断', color: PALETTE[5], points: cpuHistory.map(p => ({ts: p.ts, value: p.loadIrq}))},
    ], [cpuHistory]);

    const cpuPerCoreSeries: ChartSeries[] = useMemo(() => {
        const coreCount = cpuHistory.length > 0 ? cpuHistory[cpuHistory.length - 1].loadPerCore.length : 0;
        return Array.from({length: coreCount}, (_, i) => ({
            name: `核${i}`,
            color: PALETTE[i % PALETTE.length],
            points: cpuHistory.map(p => ({ts: p.ts, value: p.loadPerCore[i] ?? 0})),
        }));
    }, [cpuHistory]);

    const memSeries: ChartSeries[] = useMemo(() => [
        {name: '活跃', color: PALETTE[1], points: memHistory.map(p => ({ts: p.ts, value: p.active / 1024 / 1024}))},
        {name: '缓存', color: PALETTE[2], points: memHistory.map(p => ({ts: p.ts, value: p.buffcache / 1024 / 1024}))},
        {name: '可用', color: PALETTE[5], points: memHistory.map(p => ({ts: p.ts, value: p.available / 1024 / 1024}))},
    ], [memHistory]);

    const memPercentSeries: ChartSeries[] = useMemo(() => [
        {name: '内存使用率', color: PALETTE[0], points: memHistory.map(p => ({ts: p.ts, value: p.usagePercent}))},
    ], [memHistory]);

    const memSwapSeries: ChartSeries[] = useMemo(() => [
        {name: 'Swap 使用', color: PALETTE[3], points: memHistory.map(p => ({ts: p.ts, value: p.swapUsed / 1024 / 1024}))},
    ], [memHistory]);

    return (
        <View className="gap-3">
            {/* 静态信息在上 */}
            <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 12}}>
                <InfoCard icon={<Cpu size={18} color="#8b5cf6" />} color="#8b5cf6" title="CPU" subtitle={staticInfo?.cpu?.brand || '-'} items={[
                    {k: '物理核 / 逻辑核', v: staticInfo?.cpu ? `${staticInfo.cpu.physicalCores} / ${staticInfo.cpu.cores}` : '-'},
                    {k: '当前频率', v: cpu ? `${cpu.currentSpeed} MHz` : '-'},
                    {k: '温度', v: cpu && cpu.temperature != null ? `${cpu.temperature}℃` : '-'},
                ]} twoColumn={twoColumn} />
                <InfoCard icon={<MemoryStick size={18} color="#06b6d4" />} color="#06b6d4" title="内存" subtitle={mem ? `${fmtBytes(mem.used)} / ${fmtBytes(mem.total)}` : '-'} items={[
                    {k: '使用率', v: mem ? `${mem.usagePercent.toFixed(1)}%` : '-'},
                    {k: '缓存', v: mem ? fmtBytes(mem.buffcache) : '-'},
                    {k: 'Swap', v: mem ? `${fmtBytes(mem.swapUsed)} / ${fmtBytes(mem.swapTotal)}` : '-'},
                ]} twoColumn={twoColumn} />
            </View>

            {/* 实时曲线在下 */}
            <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 12}}>
                <ChartCard title="CPU 总使用率" unit="%" twoColumn={twoColumn}>
                    <LineChart series={cpuTotalSeries} height={190} unit="%" />
                </ChartCard>
                <ChartCard title="CPU 负载分解" unit="%" twoColumn={twoColumn}>
                    <LineChart series={cpuBreakdownSeries} height={190} unit="%" />
                </ChartCard>
                <ChartCard title="CPU 每核心使用率" unit="%" twoColumn={twoColumn}>
                    <LineChart series={cpuPerCoreSeries} height={190} unit="%" />
                </ChartCard>
                <ChartCard title="内存使用率" unit="%" twoColumn={twoColumn}>
                    <LineChart series={memPercentSeries} height={190} unit="%" />
                </ChartCard>
                <ChartCard title="内存占用" unit="MB" twoColumn={twoColumn}>
                    <LineChart series={memSeries} height={190} unit="MB" />
                </ChartCard>
                <ChartCard title="Swap 使用" unit="MB" twoColumn={twoColumn}>
                    <LineChart series={memSwapSeries} height={190} unit="MB" />
                </ChartCard>
            </View>
        </View>
    );
}

// ===================== I/O 标签（磁盘 + 网络） =====================
function IoTab({disk, net, staticInfo, diskHistory, netHistory, twoColumn}: {
    disk?: IDiskUsageInfo; net?: INetworkUsageInfo[]; staticInfo?: IStaticInfo;
    diskHistory: DiskSample[]; netHistory: Record<string, NetSample[]>; twoColumn: boolean;
}) {
    const diskIoSeries: ChartSeries[] = useMemo(() => [
        {name: '读', color: PALETTE[5], points: diskHistory.map(p => ({ts: p.ts, value: p.read / 1024 / 1024}))},
        {name: '写', color: PALETTE[1], points: diskHistory.map(p => ({ts: p.ts, value: p.write / 1024 / 1024}))},
    ], [diskHistory]);

    const netSeries: ChartSeries[] = useMemo(() => {
        const result: ChartSeries[] = [];
        let idx = 0;
        for (const iface of Object.keys(netHistory)) {
            const arr = netHistory[iface];
            result.push({name: `${iface}↓`, color: PALETTE[idx % PALETTE.length], points: arr.map(p => ({ts: p.ts, value: p.rx / 1024}))});
            result.push({name: `${iface}↑`, color: PALETTE[(idx + 1) % PALETTE.length], points: arr.map(p => ({ts: p.ts, value: p.tx / 1024}))});
            idx += 2;
        }
        return result;
    }, [netHistory]);

    return (
        <View className="gap-3">
            {/* 磁盘信息：优先使用实时挂载点，部分平台（如 Windows）无 fsSize 时回退到块设备信息 */}
            {disk && disk.fsSize.length > 0 && (
                <Card className="gap-2 p-4" style={{borderRadius: 12}}>
                    <Typography className="text-[13px] font-semibold text-gray-800">磁盘挂载点</Typography>
                    <Separator variant="thin" />
                    {disk.fsSize.map(f => (
                        <View key={f.mount} className="gap-1 py-1">
                            <View className="flex flex-row justify-between">
                                <Typography className="text-[12px] text-gray-600">{f.mount} ({f.type})</Typography>
                                <Typography className="text-[11px] text-gray-500">{f.use.toFixed(1)}% ({fmtBytes(f.used)} / {fmtBytes(f.size)})</Typography>
                            </View>
                            <ProgressBar percent={f.use} color={f.use > 90 ? '#ef4444' : f.use > 70 ? '#f59e0b' : '#3b82f6'} />
                        </View>
                    ))}
                </Card>
            )}
            {(!disk || disk.fsSize.length === 0) && (staticInfo?.disk?.block?.length ?? 0) > 0 && (
                <Card className="gap-2 p-4" style={{borderRadius: 12}}>
                    <Typography className="text-[13px] font-semibold text-gray-800">磁盘设备</Typography>
                    <Separator variant="thin" />
                    {staticInfo!.disk.block!.map((b, i) => (
                        <View key={b.name ?? b.identifier ?? i} className="flex flex-row items-center justify-between py-1">
                            <View className="flex flex-row items-center gap-1.5">
                                <HardDrive size={12} color="#cbd5e1" />
                                <Typography className="text-[11px] text-gray-400">{b.mount || b.name || b.identifier}</Typography>
                            </View>
                            <Typography className="text-[12px] font-medium text-gray-700">
                                {b.size ? fmtBytes(b.size) : '-'}{b.fsType ? ` · ${b.fsType}` : ''}
                            </Typography>
                        </View>
                    ))}
                </Card>
            )}

            {net && net.length > 0 && (
                <Card className="gap-2 p-4" style={{borderRadius: 12}}>
                    <Typography className="text-[13px] font-semibold text-gray-800">网络接口</Typography>
                    <Separator variant="thin" />
                    <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 8}}>
                        {net.map(n => (
                            <View key={n.iface} className="bg-gray-50 rounded-lg px-3 py-2 min-w-[140px]">
                                <Typography className="text-[12px] font-medium text-gray-700">{n.iface}</Typography>
                                <Typography className="text-[11px] text-gray-500">↓ {fmtRate(n.rxSec)}</Typography>
                                <Typography className="text-[11px] text-gray-500">↑ {fmtRate(n.txSec)}</Typography>
                            </View>
                        ))}
                    </View>
                </Card>
            )}

            <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 12}}>
                <ChartCard title="磁盘 IO 速率" unit="MB/s" twoColumn={twoColumn}>
                    <LineChart series={diskIoSeries} height={190} unit="MB/s" />
                </ChartCard>
                <ChartCard title="网络吞吐" unit="KB/s" twoColumn={twoColumn}>
                    <LineChart series={netSeries} height={190} unit="KB/s" />
                </ChartCard>
            </View>
        </View>
    );
}

// ===================== Docker 标签 =====================
function DockerTab({docker, containers, twoColumn}: {
    docker?: IDockerServiceInfo; containers?: IDockerContainerInfo[]; twoColumn: boolean;
}) {
    if (!docker) {
        return <View className="py-8 items-center"><Typography className="text-sm text-gray-400">Docker 监控未启用</Typography></View>;
    }
    return (
        <View className="gap-3">
            <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 12}}>
                <InfoCard icon={<Container size={18} color="#8b5cf6" />} color="#8b5cf6" title="Docker 服务" subtitle={docker.connected ? docker.stats.version : '未连接'} items={[
                    {k: '连接方式', v: docker.connectionType},
                    {k: '状态', v: docker.connected ? '已连接' : '未连接'},
                    {k: '端点', v: docker.endpoint},
                ]} twoColumn={twoColumn} />
                <InfoCard icon={<Layers size={18} color="#22c55e" />} color="#22c55e" title="概览" subtitle={`${docker.stats.containersRunning}/${docker.stats.containers} 运行中`} items={[
                    {k: '容器总数', v: String(docker.stats.containers)},
                    {k: '运行中', v: String(docker.stats.containersRunning)},
                    {k: '已暂停', v: String(docker.stats.containersPaused)},
                    {k: '已停止', v: String(docker.stats.containersStopped)},
                    {k: '镜像数', v: String(docker.stats.images)},
                ]} twoColumn={twoColumn} />
            </View>

            {containers && containers.length > 0 && (
                <Card className="gap-2 p-4" style={{borderRadius: 12}}>
                    <Typography className="text-[13px] font-semibold text-gray-800">容器列表（{containers.length}）</Typography>
                    <Separator variant="thin" />
                    {containers.map(c => (
                        <View key={c.id} className="gap-1 py-2 border-b border-gray-50">
                            <View className="flex flex-row justify-between items-center">
                                <Typography className="text-[13px] text-gray-800">{c.name}</Typography>
                                <Typography className="text-[11px] text-gray-500">{c.state}</Typography>
                            </View>
                            <Typography className="text-[10px] text-gray-400">{c.image}</Typography>
                            {c.usage && (
                                <View className="flex flex-row gap-3 flex-wrap">
                                    <Typography className="text-[11px] text-gray-500">CPU {c.usage.cpuPercent.toFixed(1)}%</Typography>
                                    <Typography className="text-[11px] text-gray-500">内存 {fmtBytes(c.usage.memUsage)} ({c.usage.memPercent.toFixed(1)}%)</Typography>
                                    <Typography className="text-[11px] text-gray-500">网 ↓{fmtRate(c.usage.netRx)} ↑{fmtRate(c.usage.netTx)}</Typography>
                                </View>
                            )}
                        </View>
                    ))}
                </Card>
            )}
        </View>
    );
}

function ChartCard({title, unit, twoColumn, children}: {title: string; unit?: string; twoColumn: boolean; children: React.ReactNode}) {
    return (
        <View style={{width: twoColumn ? '48.5%' : '100%'}}>
            <Card className="gap-1.5 p-4" style={{borderRadius: 12}}>
                <View className="flex-row items-center justify-between">
                    <Typography className="text-[13px] font-semibold text-gray-800">{title}</Typography>
                    {unit ? <Typography className="text-[10px] text-gray-400">{unit}</Typography> : null}
                </View>
                {children}
            </Card>
        </View>
    );
}

function ProgressBar({percent, color}: {percent: number; color: string}) {
    return (
        <View className="w-full h-1.5 bg-gray-100 rounded-full overflow-hidden">
            <View style={{width: `${Math.min(percent, 100)}%`, height: '100%', backgroundColor: color, borderRadius: 4}} />
        </View>
    );
}
