import React, {useEffect, useRef, useState} from "react";
import {Animated, Pressable, ScrollView, useWindowDimensions, View} from "react-native";
import {Card, Separator, Typography} from "heroui-native";
import {
    IDockerContainerInfo, IDockerServiceInfo, IDiskUsageInfo, IMemUsageInfo,
    INetworkUsageInfo, IStaticInfo,
    ICpuUsageInfo, IHistoryResult, SeriesName,
} from "@rsm/shared-all";
import LineChart, {ChartSeries} from "@/components/LineChart";
import {useMonitorHistory, WINDOW_OPTIONS} from "@/hooks/useMonitorHistory";
import {
    Activity, Box, Calendar, CircuitBoard, Container, Cpu, Factory, FileText,
    Gauge, HardDrive, Info, Layers, Link, MemoryStick, Microchip, Monitor,
    Network, Pause, Play, Server, Square, Tag, Terminal, Thermometer,
} from "lucide-react-native";

const PALETTE = ['#3b82f6', '#ef4444', '#22c55e', '#f59e0b', '#8b5cf6', '#06b6d4', '#ec4899', '#84cc16', '#f97316', '#14b8a6', '#6366f1', '#d946ef'];

type TabKey = 'basic' | 'core' | 'io' | 'docker';

/** 负载分解系列（与 manager SeriesName 契约一致） */
const CPU_BREAKDOWN_NAMES: string[] = [
    SeriesName.cpu.user, SeriesName.cpu.system, SeriesName.cpu.idle,
    SeriesName.cpu.nice, SeriesName.cpu.irq,
];
/** 内存容量系列（MB） */
const MEM_OCCUPY_NAMES: string[] = [SeriesName.mem.active, SeriesName.mem.buffcache, SeriesName.mem.available];

function fmtBytes(bytes: number): string {
    if (!bytes || !Number.isFinite(bytes)) return '-';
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

/** 空值统一占位，避免卡片出现 undefined / null 字样 */
function txt(v: unknown): string {
    return v === undefined || v === null || v === '' ? '-' : String(v);
}

function yesNo(v: boolean | null | undefined): string {
    return v == null ? '-' : v ? '是' : '否';
}

interface Props {
    agentId: number;
}

export default function MonitorPanel({agentId}: Props) {
    const {width} = useWindowDimensions();
    const twoColumn = width >= 900;

    const [windowMs, setWindowMs] = useState<number>(WINDOW_OPTIONS[0].ms);
    const [tab, setTab] = useState<TabKey>('core');
    const {latest, histories, loadingHistory} = useMonitorHistory(agentId, windowMs);

    const snapshot = latest?.snapshot;
    const staticInfo = latest?.staticInfo;

    return (
        <ScrollView className="flex-1 w-full" showsVerticalScrollIndicator={false}>
            {/* 概览指标卡 */}
            {snapshot && <OverviewCards cpu={snapshot.cpu} mem={snapshot.mem} net={snapshot.network} docker={snapshot.docker} />}

            {/* beszel 风格全宽滑块页签 */}
            <View className="mt-4 mb-1">
                <SlidingTabBar tab={tab} onChange={setTab} />
            </View>

            {/* 时间窗口仅在含曲线的标签展示；基础标签为纯静态信息，不需要窗口 */}
            {tab !== 'basic' && (
                <View className="flex flex-row items-center justify-end gap-2 mb-1">
                    {latest?.stale && (
                        <Typography className="text-[11px] text-amber-500">数据可能已过期</Typography>
                    )}
                    {loadingHistory && (
                        <Typography className="text-[11px] text-gray-400">历史加载中…</Typography>
                    )}
                    <WindowSegmented value={windowMs} onChange={setWindowMs} />
                </View>
            )}

            {/* 标签内容 */}
            {tab === 'basic' && <BasicTab staticInfo={staticInfo} twoColumn={twoColumn} />}
            {tab === 'core' && (
                <CoreTab
                    cpu={snapshot?.cpu} mem={snapshot?.mem}
                    staticInfo={staticInfo}
                    cpuHistory={histories.cpu} memHistory={histories.mem}
                    twoColumn={twoColumn}
                />
            )}
            {tab === 'io' && (
                <IoTab
                    disk={snapshot?.disk} net={snapshot?.network} staticInfo={staticInfo}
                    diskHistory={histories.disk} netHistory={histories.net}
                    twoColumn={twoColumn}
                />
            )}
            {tab === 'docker' && <DockerTab docker={snapshot?.docker} containers={snapshot?.containers} twoColumn={twoColumn} />}
        </ScrollView>
    );
}

// ===================== 时间窗口分段控件（beszel 风格固定窗口） =====================
function WindowSegmented({value, onChange}: {value: number; onChange: (ms: number) => void}) {
    return (
        // 确定宽度 + 百分比上限，8 个选项等宽自适应全部直接可见，窄屏按 92% 收缩，绝不撑出页面
        <View
            className="bg-gray-100 rounded-lg px-1 py-0.5 flex-row items-center"
            style={{width: 360, maxWidth: '92%'}}
        >
            {WINDOW_OPTIONS.map(opt => {
                const active = value === opt.ms;
                return (
                    <Pressable
                        key={opt.ms}
                        onPress={() => onChange(opt.ms)}
                        className={`py-1 rounded-md ${active ? 'bg-white' : ''}`}
                        style={{flex: 1, minWidth: 0, alignItems: 'center',
                            ...(active ? {shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 2, shadowOffset: {width: 0, height: 1}} : {})}}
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
                <Typography className="text-[12px] font-medium text-gray-400">{title}</Typography>
            </View>
            <Typography className="text-lg font-bold text-gray-700">{main}</Typography>
            <Typography className="text-[10px] text-gray-400">{sub}</Typography>
        </Card>
    );
}

// ===================== 全宽滑块页签（beszel 风格） =====================
const TABS: {key: TabKey; label: string}[] = [
    {key: 'basic', label: '基础'},
    {key: 'core', label: '核心'},
    {key: 'io', label: 'I/O'},
    {key: 'docker', label: 'Docker'},
];
const TAB_BAR_PAD = 4;

function SlidingTabBar({tab, onChange}: {tab: TabKey; onChange: (t: TabKey) => void}) {
    const [barWidth, setBarWidth] = useState(0);
    const slide = useRef(new Animated.Value(0)).current;
    const activeIdx = Math.max(0, TABS.findIndex(t => t.key === tab));
    const tabWidth = barWidth > 0 ? (barWidth - TAB_BAR_PAD * 2) / TABS.length : 0;

    useEffect(() => {
        Animated.spring(slide, {
            toValue: activeIdx,
            useNativeDriver: true,
            friction: 26,
            tension: 220,
        }).start();
    }, [activeIdx, slide]);

    return (
        <View
            onLayout={e => setBarWidth(e.nativeEvent.layout.width)}
            style={{
                width: '100%',
                height: 42,
                backgroundColor: '#f1f3f5',
                borderRadius: 12,
                padding: TAB_BAR_PAD,
                flexDirection: 'row',
                position: 'relative',
            }}
        >
            {/* 滑动白色滑块，覆盖整个内容区宽度，按页签等宽平移 */}
            {tabWidth > 0 && (
                <Animated.View
                    style={{
                        position: 'absolute',
                        top: TAB_BAR_PAD,
                        bottom: TAB_BAR_PAD,
                        left: TAB_BAR_PAD,
                        width: tabWidth,
                        borderRadius: 9,
                        backgroundColor: '#ffffff',
                        transform: [{translateX: Animated.multiply(slide, tabWidth)}],
                        shadowColor: '#000',
                        shadowOpacity: 0.08,
                        shadowRadius: 4,
                        shadowOffset: {width: 0, height: 2},
                    }}
                />
            )}
            {TABS.map(t => {
                const active = tab === t.key;
                return (
                    <Pressable
                        key={t.key}
                        onPress={() => onChange(t.key)}
                        style={{flex: 1, alignItems: 'center', justifyContent: 'center', zIndex: 1}}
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
    const {os, cpu, mem, disk, hardware, network, gpus} = staticInfo;
    const memTotal = (mem ?? []).reduce((a, m) => a + (m.size || 0), 0);
    const diskTotal = (disk?.layout ?? []).reduce((a, d) => a + (d.size || 0), 0);
    const netIfaces = (network ?? []).filter(n => !n.internal);

    return (
        <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 12}}>
            <InfoCard icon={<Monitor size={18} color="#3b82f6" />} color="#3b82f6" title="操作系统" subtitle={`${os.distro} ${os.release}`} items={[
                {k: '主机名', v: txt(os.hostname)},
                {k: '平台', v: txt(os.platform)},
                {k: '架构', v: txt(os.arch)},
                {k: '内核', v: txt(os.kernel)},
                {k: '系统代号', v: txt(os.codename)},
                {k: '构建版本', v: txt(os.build)},
                {k: 'UEFI', v: yesNo(os.uefi)},
                {k: '虚拟化', v: yesNo(os.hypervizor)},
                {k: '远程会话', v: yesNo(os.remoteSession)},
            ]} twoColumn={twoColumn} />
            <InfoCard icon={<Cpu size={18} color="#8b5cf6" />} color="#8b5cf6" title="CPU" subtitle={cpu.brand} items={[
                {k: '厂商', v: txt(cpu.manufacturer)},
                {k: '物理核 / 逻辑核', v: `${cpu.physicalCores} / ${cpu.cores}`},
                {k: '频率范围', v: `${cpu.speedMin} - ${cpu.speedMax} GHz`},
                {k: '处理器数量', v: txt(cpu.processors)},
                {k: '插槽', v: txt(cpu.socket)},
                {k: '虚拟化', v: yesNo(cpu.virtualization)},
                {k: '调速器', v: txt(cpu.governor)},
                {k: '二级缓存', v: cpu.cache?.l2 ? fmtBytes(cpu.cache.l2) : '-'},
                {k: '三级缓存', v: cpu.cache?.l3 ? fmtBytes(cpu.cache.l3) : '-'},
            ]} twoColumn={twoColumn} />
            <InfoCard icon={<CircuitBoard size={18} color="#22c55e" />} color="#22c55e" title="主板" subtitle={hardware.baseboard?.model || '-'} items={[
                {k: '厂商', v: txt(hardware.baseboard?.manufacturer)},
                {k: '型号', v: txt(hardware.baseboard?.model)},
                {k: '版本', v: txt(hardware.baseboard?.version)},
                {k: '序列号', v: txt(hardware.baseboard?.serial)},
                {k: '资产标签', v: txt(hardware.baseboard?.assetTag)},
            ]} twoColumn={twoColumn} />
            <InfoCard icon={<Microchip size={18} color="#f59e0b" />} color="#f59e0b" title="BIOS" subtitle={hardware.bios?.vendor || '-'} items={[
                {k: '厂商', v: txt(hardware.bios?.vendor)},
                {k: '版本', v: txt(hardware.bios?.version)},
                {k: '发布日期', v: txt(hardware.bios?.releaseDate)},
                {k: 'Revision', v: txt(hardware.bios?.revision)},
            ]} twoColumn={twoColumn} />
            <InfoCard icon={<MemoryStick size={18} color="#06b6d4" />} color="#06b6d4" title="内存条" subtitle={`${mem?.length ?? 0} 条 · 共 ${fmtBytes(memTotal)}`} items={(mem ?? []).flatMap((m, i) => ([
                {k: `插槽 ${i + 1}`, v: `${txt(m.bank)} · ${txt(m.type)}`},
                {k: `容量 ${i + 1}`, v: `${fmtBytes(m.size)}${m.clockSpeed ? ' · ' + m.clockSpeed + 'MHz' : ''}`},
                {k: `规格 ${i + 1}`, v: `${txt(m.formFactor)}${m.voltageConfigured ? ' · ' + m.voltageConfigured + 'V' : ''}`},
            ]))} twoColumn={twoColumn} />
            <InfoCard icon={<HardDrive size={18} color="#ec4899" />} color="#ec4899" title="磁盘" subtitle={`${disk?.layout?.length ?? 0} 块 · 共 ${fmtBytes(diskTotal)}`} items={(disk?.layout ?? []).flatMap((d, i) => ([
                {k: `磁盘 ${i + 1}`, v: txt(d.name || d.device)},
                {k: `容量 ${i + 1}`, v: `${fmtBytes(d.size)} · ${txt(d.type)}`},
                {k: `接口 ${i + 1}`, v: txt(d.interfaceType)},
                {k: `状态 ${i + 1}`, v: `${txt(d.smartStatus)}${d.temperature ? ' · ' + d.temperature + '℃' : ''}`},
            ]))} twoColumn={twoColumn} />
            <InfoCard icon={<Server size={18} color="#6366f1" />} color="#6366f1" title="机型" subtitle={hardware.system?.manufacturer || '-'} items={[
                {k: '型号', v: txt(hardware.system?.model)},
                {k: '版本', v: txt(hardware.system?.version)},
                {k: '序列号', v: txt(hardware.system?.serial)},
                {k: 'SKU', v: txt(hardware.system?.sku)},
                {k: 'UUID', v: txt(hardware.system?.uuid)},
                {k: '虚拟化', v: yesNo(hardware.system?.virtual)},
            ]} twoColumn={twoColumn} />
            {netIfaces.length > 0 && (
                <InfoCard icon={<Network size={18} color="#0ea5e9" />} color="#0ea5e9" title="网络接口" subtitle={`${netIfaces.length} 个接口`} items={netIfaces.flatMap((n, i) => ([
                    {k: `接口 ${i + 1}`, v: `${txt(n.iface)}${n.default ? ' (默认)' : ''}${n.virtual ? ' · 虚拟' : ''}`},
                    {k: `IPv4 ${i + 1}`, v: txt(n.ip4)},
                    {k: `MAC ${i + 1}`, v: txt(n.mac)},
                    {k: `速率 ${i + 1}`, v: n.speed ? `${n.speed} Mbps` : '-'},
                    {k: `MTU ${i + 1}`, v: txt(n.mtu)},
                ]))} twoColumn={twoColumn} />
            )}
            {gpus && gpus.length > 0 && (
                <InfoCard icon={<Monitor size={18} color="#f97316" />} color="#f97316" title="显卡" subtitle={`${gpus.length} 个`} items={gpus.flatMap((g, i) => ([
                    {k: `显卡 ${i + 1}`, v: `${txt(g.vendor)} ${txt(g.model)}`},
                    {k: `显存 ${i + 1}`, v: g.vram ? `${g.vram} MB` : '-'},
                    {k: `驱动 ${i + 1}`, v: txt(g.driverVersion)},
                ]))} twoColumn={twoColumn} />
            )}
        </View>
    );
}

/** 根据 label 语义返回对应的小图标（颜色加深，保证可读性） */
function labelIcon(label: string) {
    const l = label.toLowerCase();
    const c = '#64748b';
    const S = 13;
    if (l.includes('架构') || l.includes('arch') || l.includes('uefi')) return <CircuitBoard size={S} color={c} />;
    if (l.includes('内核') || l.includes('kernel')) return <Terminal size={S} color={c} />;
    if (l.includes('主机')) return <Server size={S} color={c} />;
    if (l.includes('厂商')) return <Factory size={S} color={c} />;
    if (l.includes('序列号') || l.includes('uuid') || l.includes('sku') || l.includes('mac') || l.includes('代号')) return <Tag size={S} color={c} />;
    if (l.includes('版本') || l.includes('revision') || l.includes('驱动')) return <FileText size={S} color={c} />;
    if (l.includes('日期')) return <Calendar size={S} color={c} />;
    if (l.includes('频率') || l.includes('速率') || l.includes('调速')) return <Gauge size={S} color={c} />;
    if (l.includes('温度')) return <Thermometer size={S} color={c} />;
    if (l.includes('处理器') || l.includes('核')) return <Cpu size={S} color={c} />;
    if (l.includes('内存') || l.includes('缓存') || l.includes('显存') || l.includes('插槽')) return <MemoryStick size={S} color={c} />;
    if (l.includes('磁盘') || l.includes('swap') || l.includes('容量')) return <HardDrive size={S} color={c} />;
    if (l.includes('型号') || l.includes('规格')) return <Box size={S} color={c} />;
    if (l.includes('虚拟化') || l.includes('平台')) return <Monitor size={S} color={c} />;
    if (l.includes('使用率') || l.includes('状态')) return <Activity size={S} color={c} />;
    if (l.includes('连接') || l.includes('网络') || l.includes('接口') || l.includes('ipv4') || l.includes('远程')) return <Network size={S} color={c} />;
    if (l.includes('端点')) return <Link size={S} color={c} />;
    if (l.includes('容器')) return <Container size={S} color={c} />;
    if (l.includes('运行中')) return <Play size={S} color={c} />;
    if (l.includes('暂停')) return <Pause size={S} color={c} />;
    if (l.includes('停止')) return <Square size={S} color={c} />;
    if (l.includes('镜像')) return <Layers size={S} color={c} />;
    return <Info size={S} color={c} />;
}

/** 静态信息明细行高（加高，拉开相邻两行的间距） */
const INFO_ROW_H = 34;
/** 明细区可见行数（6 行 ≈ 204px，与下方实时曲线图高度接近） */
const INFO_VISIBLE_ROWS = 6;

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
                <View style={{height: listH, marginTop: 4}}>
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
                                key={`${it.k}-${i}`}
                                className={`flex flex-row items-center justify-between ${i < items.length - 1 ? 'border-b border-gray-100' : ''}`}
                                style={{height: INFO_ROW_H}}
                            >
                                <View className="flex flex-row items-center gap-1.5" style={{flex: 1}}>
                                    {labelIcon(it.k)}
                                    <Typography className="text-[11px] text-gray-400" numberOfLines={1}>{it.k}</Typography>
                                </View>
                                <Typography className="text-[12px] font-medium text-gray-500 ml-2 flex-1 text-right" numberOfLines={1}>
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

// ===================== 历史系列 -> 图表系列 =====================

/** 把 manager 返回的历史结果转为图表系列；pick 为空时取全部系列 */
function toChartSeries(result: IHistoryResult | null, pick?: (name: string) => boolean): ChartSeries[] {
    if (!result) return [];
    const picked = pick ? result.series.filter(s => pick(s.name)) : result.series;
    return picked.map((s, i) => ({
        name: s.name,
        color: PALETTE[i % PALETTE.length],
        points: s.points,
    }));
}

// ===================== 核心标签（CPU + 内存） =====================
function CoreTab({cpu, mem, staticInfo, cpuHistory, memHistory, twoColumn}: {
    cpu?: ICpuUsageInfo; mem?: IMemUsageInfo; staticInfo?: IStaticInfo;
    cpuHistory: IHistoryResult | null; memHistory: IHistoryResult | null; twoColumn: boolean;
}) {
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

            {/* 历史曲线在下（数据来自 queryHistory 回填 + 实时拼接） */}
            <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 12}}>
                <ChartCard title="CPU 总使用率" unit="%" twoColumn={twoColumn}>
                    <LineChart series={toChartSeries(cpuHistory, n => n === SeriesName.cpu.load)} height={190} unit="%" />
                </ChartCard>
                <ChartCard title="CPU 负载分解" unit="%" twoColumn={twoColumn}>
                    <LineChart series={toChartSeries(cpuHistory, n => CPU_BREAKDOWN_NAMES.includes(n))} height={190} unit="%" />
                </ChartCard>
                <ChartCard title="CPU 每核心使用率" unit="%" twoColumn={twoColumn}>
                    <LineChart series={toChartSeries(cpuHistory, n => n.startsWith('核心'))} height={190} unit="%" />
                </ChartCard>
                <ChartCard title="内存使用率" unit="%" twoColumn={twoColumn}>
                    <LineChart series={toChartSeries(memHistory, n => n === SeriesName.mem.usagePercent)} height={190} unit="%" />
                </ChartCard>
                <ChartCard title="内存占用" unit="MB" twoColumn={twoColumn}>
                    <LineChart series={toChartSeries(memHistory, n => MEM_OCCUPY_NAMES.includes(n))} height={190} unit="MB" />
                </ChartCard>
                <ChartCard title="Swap 使用" unit="MB" twoColumn={twoColumn}>
                    <LineChart series={toChartSeries(memHistory, n => n === SeriesName.mem.swapUsed)} height={190} unit="MB" />
                </ChartCard>
            </View>
        </View>
    );
}

// ===================== I/O 标签（磁盘 + 网络） =====================
function IoTab({disk, net, staticInfo, diskHistory, netHistory, twoColumn}: {
    disk?: IDiskUsageInfo; net?: INetworkUsageInfo[]; staticInfo?: IStaticInfo;
    diskHistory: IHistoryResult | null; netHistory: IHistoryResult | null; twoColumn: boolean;
}) {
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
                                <HardDrive size={13} color="#64748b" />
                                <Typography className="text-[11px] text-gray-500">{b.mount || b.name || b.identifier}</Typography>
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
                    <LineChart
                        series={toChartSeries(diskHistory, n => n === SeriesName.disk.readRate || n === SeriesName.disk.writeRate)}
                        height={190}
                        unit="MB/s"
                    />
                </ChartCard>
                <ChartCard title="网络吞吐" unit="KB/s" twoColumn={twoColumn}>
                    <LineChart series={toChartSeries(netHistory)} height={190} unit="KB/s" />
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
    const [hovered, setHovered] = useState(false);
    return (
        <View
            style={{width: twoColumn ? '48.5%' : '100%', zIndex: hovered ? 20 : 1, overflow: 'visible'}}
            {...({onMouseEnter: () => setHovered(true), onMouseLeave: () => setHovered(false)} as any)}
        >
            <Card className="gap-1.5 p-4" style={{borderRadius: 12, overflow: 'visible'}}>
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
