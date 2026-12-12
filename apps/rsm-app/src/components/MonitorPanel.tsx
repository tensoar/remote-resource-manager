import React, {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {Animated, Modal, PanResponder, Platform, Pressable, ScrollView, Text, useWindowDimensions, View} from "react-native";
import {Card, Separator, Typography} from "heroui-native";
import {
    IDockerContainerInfo, IDockerServiceInfo, IDiskUsageInfo, IMemUsageInfo,
    IMonitorSnapshot, INetworkUsageInfo, IStaticInfo,
    ICpuUsageInfo, IHistoryResult, SeriesName,
    formatBytes, formatByteRate, formatDateTime, formatUptime,
} from "@rsm/shared-all";
import LineChart, {ChartSeries} from "@/components/LineChart";
import {ActionMenu, RowMenuButton, type ActionMenuRect} from "@/components/ActionMenu";
import Svg, {Line as SvgLine, Path as SvgPath} from "react-native-svg";
import {RestHub} from "@/rest";
import {MessageHub} from "@/util";
import {DAY_MS, useMonitorHistory} from "@/hooks/useMonitorHistory";
import {useMonitorWindow} from "@/hooks/useMonitorWindow";
import {useSettings} from "@/hooks/useSettings";
import {
    Activity, Barcode, Box, Calendar, ChevronLeft, ChevronRight, CircuitBoard, Clock, Container, Cpu, Database, Factory, FileText,
    Gauge, HardDrive, Hash, Info, Layers, Link, MemoryStick, Microchip, Monitor,
    Network, Pause, Play, Power, RefreshCw, Server, ShieldCheck, Square, Tag, Terminal, Thermometer, Timer, TriangleAlert, X,
} from "lucide-react-native";

const PALETTE = ['#3b82f6', '#ef4444', '#22c55e', '#f59e0b', '#8b5cf6', '#06b6d4', '#ec4899', '#84cc16', '#f97316', '#14b8a6', '#6366f1', '#d946ef'];

type TabKey = 'basic' | 'core' | 'disk' | 'net' | 'docker';

/** 负载分解系列（与 manager SeriesName 契约一致） */
const CPU_BREAKDOWN_NAMES: string[] = [
    SeriesName.cpu.user, SeriesName.cpu.system, SeriesName.cpu.idle,
    SeriesName.cpu.nice, SeriesName.cpu.irq,
];
/** 系统负载系列（1/5/15 分钟） */
const LOAD_AVG_NAMES: string[] = [
    SeriesName.cpu.loadAvg1, SeriesName.cpu.loadAvg5, SeriesName.cpu.loadAvg15,
];
/** 内存容量系列（MB） */
const MEM_OCCUPY_NAMES: string[] = [SeriesName.mem.active, SeriesName.mem.buffcache, SeriesName.mem.available];

/** 空值统一占位，避免卡片出现 undefined / null 字样 */
function txt(v: unknown): string {
    return v === undefined || v === null || v === '' ? '-' : String(v);
}

function yesNo(v: boolean | null | undefined): string {
    return v == null ? '-' : v ? '是' : '否';
}

/** SMART 上报时间：精确到秒，便于确认手动刷新是否已生效 */
function formatSmartTime(ts: number): string {
    return `${formatDateTime(ts)}:${String(new Date(ts).getSeconds()).padStart(2, '0')}`;
}

/** 通电时长友好展示：小时 -> x 年 x 天 x 小时（1 年按 365 天） */
function formatPowerOnHours(hours: number): string {
    if (!Number.isFinite(hours) || hours < 0) return '-';
    const total = Math.floor(hours);
    const years = Math.floor(total / (365 * 24));
    const days = Math.floor((total % (365 * 24)) / 24);
    const rest = total % 24;
    const parts: string[] = [];
    if (years > 0) parts.push(`${years} 年`);
    if (days > 0) parts.push(`${days} 天`);
    if (rest > 0 || parts.length === 0) parts.push(`${rest} 小时`);
    return parts.join(' ');
}

interface Props {
    agentId: number;
}

export default function MonitorPanel({agentId}: Props) {
    const {width} = useWindowDimensions();
    const {settings} = useSettings();
    // 单列设置下所有卡片占满整行；双列在宽屏下生效，窄屏仍自动单列
    const twoColumn = settings.overviewColumns !== 'single' && width >= 900;

    const [tab, setTab] = useState<TabKey>('basic');
    const {option, customRange, selectOption, applyRange, setChartsVisible} = useMonitorWindow();

    // 基础标签没有曲线，通知菜单栏隐藏时间窗口选择
    useEffect(() => {
        setChartsVisible(tab !== 'basic');
    }, [tab, setChartsVisible]);
    useEffect(() => () => setChartsVisible(true), [setChartsVisible]);

    // 自定义区间以用户选定起止为准，固定窗口则按窗口长度向前推算
    const windowMs = option.custom ? (customRange ? customRange.end - customRange.start : DAY_MS) : option.ms;
    const activeRange = option.custom ? customRange : null;
    const {latest, histories, loadingHistory, refreshLatest} = useMonitorHistory(agentId, windowMs, activeRange);

    const snapshot = latest?.snapshot;
    const staticInfo = latest?.staticInfo;

    // 手动刷新 SMART：让 agent 立即重新采集一次，并等待 manager 缓存出现新的采集时间
    const [refreshingSmart, setRefreshingSmart] = useState(false);
    const [smartRefreshError, setSmartRefreshError] = useState<string | null>(null);
    const refreshSmart = useCallback(async () => {
        if (refreshingSmart) return;
        setRefreshingSmart(true);
        setSmartRefreshError(null);
        try {
            const res = await RestHub.refreshAgentStaticInfo(agentId);
            if (!res.isOk() || !res.data) {
                setSmartRefreshError(res.msg || '请确认客户端已启动并升级到最新版本');
                return;
            }
            const target = res.data.collectedAt;
            // agent 采集完成后会立即上送一次，这里轮询等待 manager 缓存更新到新时间戳
            for (let i = 0; i < 8; i++) {
                const snap = await refreshLatest();
                if (snap && (snap.staticInfo?.collectedAt ?? 0) >= target) return;
                await new Promise(r => setTimeout(r, 700));
            }
            setSmartRefreshError('刷新超时，请稍后重试');
        } catch (e: any) {
            setSmartRefreshError(e?.message || '刷新失败');
        } finally {
            setRefreshingSmart(false);
        }
    }, [agentId, refreshLatest, refreshingSmart]);

    return (
        <ScrollView
            className="flex-1 w-full"
            showsVerticalScrollIndicator={false}
            nestedScrollEnabled
            contentContainerStyle={{paddingBottom: 20}}
        >
            {/* beszel 风格概要卡：基础信息 + 实时指标合并为一条紧凑全宽卡片 */}
            <OverviewCard
                snapshot={snapshot}
                staticInfo={staticInfo}
                loadingHistory={loadingHistory}
            />

            {/* beszel 风格全宽滑块页签（上下间距保持一致） */}
            <View style={{marginTop: 16, marginBottom: 16}}>
                <SlidingTabBar tab={tab} onChange={setTab} />
            </View>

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
            {tab === 'disk' && (
                <DiskTab
                    disk={snapshot?.disk} staticInfo={staticInfo}
                    diskHistory={histories.disk}
                    twoColumn={twoColumn}
                    refreshingSmart={refreshingSmart}
                    smartRefreshError={smartRefreshError}
                    onRefreshSmart={refreshSmart}
                />
            )}
            {tab === 'net' && (
                <NetTab
                    net={snapshot?.network} staticInfo={staticInfo}
                    netHistory={histories.net}
                    twoColumn={twoColumn}
                />
            )}
            {tab === 'docker' && (
                <DockerTab
                    agentId={agentId}
                    docker={snapshot?.docker} containers={snapshot?.containers} twoColumn={twoColumn}
                />
            )}
        </ScrollView>
    );
}

// ===================== 概览卡片（beszel 风格概要设计） =====================
/** 横向滚动行：Web 显示左右箭头，移动端直接手势滑动 */
function HScrollRow({children, gap = 10}: {children: React.ReactNode; gap?: number}) {
    const ref = useRef<ScrollView>(null);
    const [x, setX] = useState(0);
    const [contentW, setContentW] = useState(0);
    const [viewW, setViewW] = useState(0);
    const canLeft = x > 2;
    const canRight = x < contentW - viewW - 2;
    const scrollBy = (dx: number) => {
        const max = Math.max(0, contentW - viewW);
        ref.current?.scrollTo({x: Math.max(0, Math.min(max, x + dx)), animated: true});
    };
    const showArrows = Platform.OS === 'web' && contentW > viewW + 2;
    return (
        <View style={{flexDirection: 'row', alignItems: 'center', gap: 6, width: '100%'}}>
            {showArrows && (
                <Pressable
                    onPress={() => scrollBy(-160)}
                    style={{width: 22, height: 22, alignItems: 'center', justifyContent: 'center', opacity: canLeft ? 1 : 0.3}}
                >
                    <ChevronLeft size={15} color="#64748b" />
                </Pressable>
            )}
            <ScrollView
                ref={ref}
                horizontal
                showsHorizontalScrollIndicator={false}
                scrollEventThrottle={16}
                onScroll={e => setX(e.nativeEvent.contentOffset.x)}
                onContentSizeChange={w => setContentW(w)}
                onLayout={e => setViewW(e.nativeEvent.layout.width)}
                style={{flex: 1, minWidth: 0}}
                contentContainerStyle={{flexDirection: 'row', alignItems: 'center', gap}}
            >
                {children}
            </ScrollView>
            {showArrows && (
                <Pressable
                    onPress={() => scrollBy(160)}
                    style={{width: 22, height: 22, alignItems: 'center', justifyContent: 'center', opacity: canRight ? 1 : 0.3}}
                >
                    <ChevronRight size={15} color="#64748b" />
                </Pressable>
            )}
        </View>
    );
}

export function OverviewCard({snapshot, staticInfo, loadingHistory}: {
    snapshot?: IMonitorSnapshot;
    staticInfo?: IStaticInfo;
    loadingHistory?: boolean;
}) {
    const os = staticInfo?.os;
    const cpu = staticInfo?.cpu;
    const memLayout = staticInfo?.mem ?? [];
    const memTotal = memLayout.reduce((a, m) => a + (m.size || 0), 0);
    const memType = memLayout.find(m => m.type)?.type;
    const netIfaces = (staticInfo?.network ?? []).filter(n => !n.internal);
    const ip = netIfaces.find(n => n.default)?.ip4 || netIfaces.map(n => n.ip4).find(Boolean) || '-';

    const rx = snapshot?.network.reduce((a, s) => a + s.rxSec, 0) ?? 0;
    const tx = snapshot?.network.reduce((a, s) => a + s.txSec, 0) ?? 0;
    const docker = snapshot?.docker;
    const {width} = useWindowDimensions();
    const compact = width < 900;

    // 实时指标：图标 + 文字，无背景色；Docker 未启用时不展示
    const live = [
        {icon: <Cpu size={14} color="#3b82f6" />, label: 'CPU', value: snapshot ? `${snapshot.cpu.load.toFixed(1)}%` : '-'},
        {icon: <MemoryStick size={14} color="#22c55e" />, label: '内存', value: snapshot ? `${snapshot.mem.usagePercent.toFixed(1)}%` : '-'},
        {icon: <Network size={14} color="#f59e0b" />, label: '网络', value: snapshot ? `↓${formatByteRate(rx)} ↑${formatByteRate(tx)}` : '-'},
        ...(docker?.enabled
            ? [{
                icon: <Container size={14} color="#8b5cf6" />,
                label: 'Docker',
                value: !docker.installed ? '未安装'
                    : docker.connected ? `${docker.stats.containersRunning}/${docker.stats.containers}` : '未连接',
            }]
            : []),
    ];

    // 静态概要：单行内联展示，CPU 品牌与线程数合并为一项
    const items: {icon: React.ReactNode; label: string; value: string}[] = [
        {icon: <Network size={14} color="#64748b" />, label: 'IP 地址', value: txt(ip)},
        {icon: <Monitor size={14} color="#64748b" />, label: '系统', value: os ? `${os.distro} ${os.release}` : '-'},
        {icon: <CircuitBoard size={14} color="#64748b" />, label: '架构', value: txt(os?.arch)},
        {icon: <Cpu size={14} color="#64748b" />, label: 'CPU', value: cpu ? `${cpu.brand}（${cpu.cores} 线程）` : '-'},
        {
            icon: <MemoryStick size={14} color="#64748b" />, label: '内存',
            value: memTotal > 0
                ? `${formatBytes(memTotal)}${memType ? ' · ' + memType : ''}`
                : (snapshot ? formatBytes(snapshot.mem.total) : '-'),
        },
        {icon: <Timer size={14} color="#64748b" />, label: '启动时长', value: formatUptime(snapshot?.uptime)},
    ];

    const renderLive = () => live.map(l => (
        <View key={l.label} className="flex flex-row items-center" style={{gap: 4}}>
            {l.icon}
            <Typography className="text-gray-400" style={{fontSize: 10, lineHeight: 14}}>{l.label}</Typography>
            <Typography className="font-semibold text-gray-600" style={{fontSize: 11, lineHeight: 14}}>{l.value}</Typography>
        </View>
    ));

    const renderItems = () => items.map((it, i) => (
        <View key={it.label} className="flex flex-row items-center" style={{gap: 8}}>
            {i > 0 && <View style={{width: 1, height: 14, backgroundColor: '#e5e7eb'}} />}
            <View className="flex flex-row items-center" style={{gap: 4}}>
                {it.icon}
                <Typography className="text-gray-400" style={{fontSize: 11, lineHeight: 14}}>{it.label}</Typography>
                <Typography className="text-gray-500" numberOfLines={1} style={{fontSize: 12, lineHeight: 14, maxWidth: compact ? 320 : 220}}>
                    {it.value}
                </Typography>
            </View>
        </View>
    ));

    return (
        <Card className="p-3 mt-2" style={{borderRadius: 12}}>
            <View style={{gap: 8}}>
                {/* 第一行：主机名 + 实时指标 */}
                <View className="flex flex-row items-center" style={{flexWrap: 'wrap', columnGap: 8, rowGap: 6}}>
                    <View style={{width: 26, height: 26, borderRadius: 8, backgroundColor: '#3b82f618', alignItems: 'center', justifyContent: 'center'}}>
                        <Server size={14} color="#3b82f6" />
                    </View>
                    <Typography className="font-semibold text-gray-600" style={{fontSize: 13, lineHeight: 18}} numberOfLines={1}>{txt(os?.hostname)}</Typography>
                    {compact ? (
                        <>
                            {loadingHistory && <Typography className="text-gray-400" style={{fontSize: 10, lineHeight: 14}}>历史加载中…</Typography>}
                        </>
                    ) : (
                        <>
                            {renderLive()}
                            {loadingHistory && <Typography className="text-gray-400" style={{fontSize: 10, lineHeight: 14}}>历史加载中…</Typography>}
                        </>
                    )}
                </View>

                {/* 小屏：实时指标单独一行，可左右滑动 */}
                {compact && <HScrollRow gap={16}>{renderLive()}</HScrollRow>}

                {/* 静态概要单独一行：Web 箭头滑动，移动端手势滑动 */}
                <HScrollRow gap={10}>{renderItems()}</HScrollRow>
            </View>
        </Card>
    );
}

// ===================== 全宽滑块页签（beszel 风格） =====================
const TABS: {key: TabKey; label: string}[] = [
    {key: 'basic', label: '基础'},
    {key: 'core', label: '核心'},
    {key: 'disk', label: '硬盘'},
    {key: 'net', label: '网络'},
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
                // 轨道使用中性灰色，与全局背景形成区分
                backgroundColor: '#e8e8e8',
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
                        // 选中态：白色滑块
                        backgroundColor: '#ffffff',
                        transform: [{translateX: Animated.multiply(slide, tabWidth)}],
                        shadowColor: '#000',
                        shadowOpacity: 0.06,
                        shadowRadius: 3,
                        shadowOffset: {width: 0, height: 1},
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
                        <Typography
                            className={active ? 'text-blue-600 font-semibold' : 'text-gray-500'}
                            style={{fontSize: 13, lineHeight: 18}}
                        >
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
    const {os, hardware, network, gpus} = staticInfo;
    const netIfaces = (network ?? []).filter(n => !n.internal);

    return (
        <View style={{flexDirection: 'row', flexWrap: 'wrap', rowGap: 12, justifyContent: 'space-between'}}>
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

/** 静态信息明细单元格高度（宽屏：label/value 同行） */
const INFO_CELL_H = 32;
/** 小屏（label/value 上下堆叠）单元格高度，需留出上下间隔 */
const INFO_CELL_H_MOBILE = 46;
/** 明细区可见行数（每个视觉行包含两个 Item） */
const INFO_VISIBLE_ROWS = 4;

function InfoCard({icon, color, title, subtitle, items, twoColumn, visibleRows = INFO_VISIBLE_ROWS}: {
    icon: React.ReactNode; color: string; title: string; subtitle: string;
    items: {k: string; v: string}[]; twoColumn: boolean; visibleRows?: number;
}) {
    const [scrollY, setScrollY] = useState(0);
    const [contentH, setContentH] = useState(0);
    const [viewH, setViewH] = useState(0);
    const {width} = useWindowDimensions();
    // 内部布局只由屏幕宽度决定：单列展示模式只改变卡片宽度，不应变成移动端上下结构
    const compactScreen = width < 900;

    const cellH = compactScreen ? INFO_CELL_H_MOBILE : INFO_CELL_H;
    // 小屏单列时高度自适应：内容少时收缩，最多不超过可见行数对应高度
    const rowsNeeded = Math.ceil(items.length / 2);
    const visibleRowCount = compactScreen ? Math.min(visibleRows, rowsNeeded) : visibleRows;
    const listH = cellH * visibleRowCount;
    const overflow = contentH > viewH + 2;
    const thumbH = overflow ? Math.max(28, viewH * (viewH / contentH)) : viewH;
    const thumbY = overflow ? (scrollY / Math.max(1, contentH - viewH)) * (viewH - thumbH) : 0;

    return (
        <View style={{width: twoColumn ? '49.5%' : '100%'}}>
            <Card className="gap-2 p-4" style={{borderRadius: 12}}>
                <View className="flex flex-row items-center gap-2.5">
                    <View style={{width: 34, height: 34, borderRadius: 9, backgroundColor: color + '18', alignItems: 'center', justifyContent: 'center'}}>
                        {icon}
                    </View>
                    <View className="flex-1">
                        <Typography className="text-[13px] font-semibold text-gray-800">{title}</Typography>
                        <Typography className="text-gray-400" style={{fontSize: 11, lineHeight: 15}} numberOfLines={1}>{subtitle}</Typography>
                    </View>
                </View>

                {/* 固定高度的明细区，超出可滚动 */}
                <View style={{height: listH, marginTop: 4}}>
                    <ScrollView
                        showsVerticalScrollIndicator={false}
                        scrollEventThrottle={16}
                        // Android 上嵌套在外层 ScrollView 里时，默认不接管手势（滑动会传给整页），
                        // 必须开启 nestedScrollEnabled 才能在内层独立滚动
                        nestedScrollEnabled
                        onScroll={e => setScrollY(e.nativeEvent.contentOffset.y)}
                        onContentSizeChange={(_, h) => setContentH(h)}
                        onLayout={e => setViewH(e.nativeEvent.layout.height)}
                        style={{marginRight: overflow ? 8 : 0}}
                    >
                        <View style={{flexDirection: 'row', flexWrap: 'wrap'}}>
                            {items.map((it, i) => {
                                const isLeft = i % 2 === 0;
                                return (
                                    <View
                                        key={`${it.k}-${i}`}
                                        style={{
                                            width: '50%',
                                            height: cellH,
                                            paddingVertical: 0,
                                            paddingLeft: isLeft ? 0 : 16,
                                            paddingRight: isLeft ? 16 : 0,
                                        }}
                                    >
                                        {/* 宽屏：label 与 value 同一行；窄屏（移动端 UI）：value 换行到 label 下方 */}
                                        {!compactScreen ? (
                                            <View style={{flexDirection: 'row', alignItems: 'center', height: '100%'}}>
                                                <View className="flex flex-row items-center gap-1.5" style={{flexShrink: 1}}>
                                                    {labelIcon(it.k)}
                                                    <Typography className="text-gray-400" style={{fontSize: 13, lineHeight: 15}} numberOfLines={1}>
                                                        {it.k}
                                                    </Typography>
                                                </View>
                                                <View style={{flex: 1, minWidth: 0, marginLeft: 8}}>
                                                    <Typography
                                                        className="font-semibold text-gray-700 text-right"
                                                        style={{fontSize: 12, lineHeight: 16, letterSpacing: 0.2}}
                                                        numberOfLines={1}
                                                    >
                                                        {it.v}
                                                    </Typography>
                                                </View>
                                            </View>
                                        ) : (
                                            <View style={{height: '100%', justifyContent: 'center'}}>
                                                <View className="flex flex-row items-center gap-1.5">
                                                    {labelIcon(it.k)}
                                                    <Typography className="text-gray-400" style={{fontSize: 13, lineHeight: 15}} numberOfLines={1}>
                                                        {it.k}
                                                    </Typography>
                                                </View>
                                                <Typography
                                                    className="font-semibold text-gray-700"
                                                    style={{fontSize: 12, lineHeight: 16, letterSpacing: 0.2, marginTop: 0}}
                                                    numberOfLines={1}
                                                >
                                                    {it.v}
                                                </Typography>
                                            </View>
                                        )}
                                    </View>
                                );
                            })}
                        </View>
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
    const [coreView, setCoreView] = useState<'line' | 'grid'>('line');
    const coreSeries = toChartSeries(cpuHistory, n => n.startsWith('核心'));
    return (
        <View className="gap-3">
            {/* 静态信息在上（CPU / 内存尽量展示更多细节） */}
            <View style={{flexDirection: 'row', flexWrap: 'wrap', rowGap: 12, justifyContent: 'space-between'}}>
                <InfoCard icon={<Cpu size={18} color="#8b5cf6" />} color="#8b5cf6" title="CPU" subtitle={staticInfo?.cpu?.brand || '-'} items={[
                    {k: '厂商', v: txt(staticInfo?.cpu?.manufacturer)},
                    {k: '型号', v: txt(staticInfo?.cpu?.model)},
                    {k: '物理核 / 逻辑核', v: staticInfo?.cpu ? `${staticInfo.cpu.physicalCores} / ${staticInfo.cpu.cores}` : '-'},
                    {k: '能效核 / 性能核', v: staticInfo?.cpu ? `${staticInfo.cpu.efficiencyCores ?? '-'} / ${staticInfo.cpu.performanceCores ?? '-'}` : '-'},
                    {k: '处理器数量', v: txt(staticInfo?.cpu?.processors)},
                    {k: '插槽', v: txt(staticInfo?.cpu?.socket)},
                    {k: '频率范围', v: staticInfo?.cpu ? `${staticInfo.cpu.speedMin} - ${staticInfo.cpu.speedMax} GHz` : '-'},
                    {k: '当前频率', v: cpu ? `${cpu.currentSpeed} MHz` : '-'},
                    {k: '温度', v: cpu && cpu.temperature != null ? `${cpu.temperature}℃` : '-'},
                    {k: '电压', v: txt(staticInfo?.cpu?.voltage)},
                    {
                        k: '一级缓存',
                        v: staticInfo?.cpu?.cache ? formatBytes((staticInfo.cpu.cache.l1d || 0) + (staticInfo.cpu.cache.l1i || 0)) : '-',
                    },
                    {k: '二级缓存', v: staticInfo?.cpu?.cache?.l2 ? formatBytes(staticInfo.cpu.cache.l2) : '-'},
                    {k: '三级缓存', v: staticInfo?.cpu?.cache?.l3 ? formatBytes(staticInfo.cpu.cache.l3) : '-'},
                    {k: '虚拟化', v: yesNo(staticInfo?.cpu?.virtualization)},
                    {k: '调速器', v: txt(staticInfo?.cpu?.governor)},
                    {k: '系列', v: txt(staticInfo?.cpu?.family)},
                    {k: '步进', v: txt(staticInfo?.cpu?.stepping)},
                    {k: '修订', v: txt(staticInfo?.cpu?.revision)},
                ]} twoColumn={twoColumn} visibleRows={4} />
                <InfoCard
                    icon={<MemoryStick size={18} color="#06b6d4" />}
                    color="#06b6d4"
                    title="内存"
                    subtitle={`${staticInfo?.mem?.length ?? 0} 条 · 共 ${formatBytes((staticInfo?.mem ?? []).reduce((a, m) => a + (m.size || 0), 0))}`}
                    items={[
                        {k: '使用率', v: mem ? `${mem.usagePercent.toFixed(1)}%` : '-'},
                        {k: '已用 / 总量', v: mem ? `${formatBytes(mem.used)} / ${formatBytes(mem.total)}` : '-'},
                        {k: '空闲', v: mem ? formatBytes(mem.free) : '-'},
                        {k: '可用', v: mem ? formatBytes(mem.available) : '-'},
                        {k: '活跃', v: mem ? formatBytes(mem.active) : '-'},
                        {k: '缓存', v: mem ? formatBytes(mem.buffcache) : '-'},
                        {k: '可回收', v: mem ? formatBytes(mem.reclaimable) : '-'},
                        {k: 'Swap 使用', v: mem ? `${formatBytes(mem.swapUsed)} / ${formatBytes(mem.swapTotal)}` : '-'},
                        {k: 'Swap 使用率', v: mem ? `${mem.swapUsagePercent.toFixed(1)}%` : '-'},
                        ...(staticInfo?.mem ?? []).flatMap((m, i) => ([
                            {k: `插槽 ${i + 1}`, v: `${txt(m.bank)} · ${txt(m.type)}`},
                            {k: `容量 ${i + 1}`, v: `${formatBytes(m.size)}${m.clockSpeed ? ' · ' + m.clockSpeed + 'MHz' : ''}`},
                            {k: `规格 ${i + 1}`, v: `${txt(m.formFactor)}${m.ecc != null ? ' · ECC ' + (m.ecc ? '是' : '否') : ''}`},
                            {k: `厂商 ${i + 1}`, v: txt(m.manufacturer)},
                            {k: `型号 ${i + 1}`, v: txt(m.partNum)},
                            {k: `序列号 ${i + 1}`, v: txt(m.serialNum)},
                            {k: `电压 ${i + 1}`, v: m.voltageConfigured != null ? `${m.voltageConfigured} V` : '-'},
                        ])),
                    ]}
                    twoColumn={twoColumn}
                    visibleRows={4}
                />
            </View>

            {/* 历史曲线在下（数据来自 queryHistory 回填 + 实时拼接） */}
            <View style={{flexDirection: 'row', flexWrap: 'wrap', rowGap: 12, justifyContent: 'space-between'}}>
                <ChartCard title="CPU 总使用率" unit="%" twoColumn={twoColumn} icon={<Cpu size={15} color="#8b5cf6" />}>
                    <LineChart series={toChartSeries(cpuHistory, n => n === SeriesName.cpu.load)} height={190} unit="%" />
                </ChartCard>
                <ChartCard title="系统负载" twoColumn={twoColumn} icon={<Gauge size={15} color="#8b5cf6" />}>
                    <LineChart series={toChartSeries(cpuHistory, n => LOAD_AVG_NAMES.includes(n))} height={190} />
                </ChartCard>
                <ChartCard title="CPU 负载分解" unit="%" twoColumn={twoColumn} icon={<Activity size={15} color="#8b5cf6" />}>
                    <LineChart series={toChartSeries(cpuHistory, n => CPU_BREAKDOWN_NAMES.includes(n))} height={190} unit="%" />
                </ChartCard>
                <ChartCard
                    title="CPU 每核心使用率"
                    unit="%"
                    twoColumn={twoColumn}
                    icon={<Microchip size={15} color="#8b5cf6" />}
                    extra={<ViewToggle
                        value={coreView}
                        onChange={setCoreView}
                        options={[{value: 'line', label: '曲线'}, {value: 'grid', label: '宫格'}]}
                    />}
                >
                    <View style={{height: CORE_CARD_CONTENT_H}}>
                        {coreView === 'line'
                            ? <LineChart series={coreSeries} height={190} unit="%" />
                            : <CoreGrid series={coreSeries} height={CORE_CARD_CONTENT_H} />}
                    </View>
                </ChartCard>
                <ChartCard title="内存使用率" unit="%" twoColumn={twoColumn} icon={<MemoryStick size={15} color="#06b6d4" />}>
                    <LineChart series={toChartSeries(memHistory, n => n === SeriesName.mem.usagePercent)} height={190} unit="%" />
                </ChartCard>
                <ChartCard title="内存占用" unit="MB" twoColumn={twoColumn} icon={<Layers size={15} color="#06b6d4" />}>
                    <LineChart series={toChartSeries(memHistory, n => MEM_OCCUPY_NAMES.includes(n))} height={190} unit="MB" />
                </ChartCard>
                <ChartCard title="Swap 使用" unit="MB" twoColumn={twoColumn} icon={<HardDrive size={15} color="#64748b" />}>
                    <LineChart series={toChartSeries(memHistory, n => n === SeriesName.mem.swapUsed)} height={190} unit="MB" />
                </ChartCard>
            </View>
        </View>
    );
}

// ===================== 核心使用率宫格视图 =====================
const CORE_GAP = 8;
/** 与「曲线」视图内容高度保持一致（图例 26 + 图表 190），保证切换时卡片高度不变 */
const CORE_CARD_CONTENT_H = 216;
/** 底部预留的自绘横向滚动条高度，避免滚动条遮挡宫格 */
const CORE_SCROLLBAR_H = 8;
const CORE_TILE_H = 62;

/** 卡片标题后的双段滑动开关 */
function ViewToggle<T extends string>({value, options, onChange}: {
    value: T;
    options: {value: T; label: string}[];
    onChange: (v: T) => void;
}) {
    const [barWidth, setBarWidth] = useState(0);
    const activeIdx = Math.max(0, options.findIndex(o => o.value === value));
    const slide = useRef(new Animated.Value(activeIdx)).current;
    const segWidth = barWidth > 0 ? (barWidth - 4) / options.length : 0;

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
                // 与卡片标题行高度（20）一致，避免 CPU 卡片比其它卡片高
                width: 86, height: 20, borderRadius: 6, padding: 2,
                backgroundColor: '#e8e8e8', flexDirection: 'row', position: 'relative',
            }}
        >
            {segWidth > 0 && (
                <Animated.View
                    style={{
                        position: 'absolute', top: 2, bottom: 2, left: 2, width: segWidth,
                        borderRadius: 4, backgroundColor: '#ffffff',
                        transform: [{translateX: Animated.multiply(slide, segWidth)}],
                        shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 2, shadowOffset: {width: 0, height: 1},
                    }}
                />
            )}
            {options.map(o => {
                const active = value === o.value;
                return (
                    <Pressable
                        key={o.value}
                        onPress={() => onChange(o.value)}
                        style={{flex: 1, alignItems: 'center', justifyContent: 'center', zIndex: 1}}
                    >
                        <Text style={{
                            fontSize: 10, lineHeight: 14,
                            color: active ? '#2563eb' : '#6b7280',
                            fontWeight: active ? '600' : '400',
                        }}>
                            {o.label}
                        </Text>
                    </Pressable>
                );
            })}
        </View>
    );
}

function coreIndexOf(name: string): number {
    const i = Number(name.replace(/^核心/, ''));
    return Number.isFinite(i) ? i : 0;
}

/** 每核心使用率宫格：固定 0-100% 纵轴，按可用宽度排布，放不下时横向滚动 */
function CoreGrid({series, height}: {series: ChartSeries[]; height: number}) {
    const {width: windowWidth} = useWindowDimensions();
    const [boxWidth, setBoxWidth] = useState(0);
    const [scrollX, setScrollX] = useState(0);
    const [contentWidth, setContentWidth] = useState(0);
    const [viewWidth, setViewWidth] = useState(0);
    const scrollRef = useRef<ScrollView>(null);
    const dragStart = useRef(0);
    const metrics = useRef({x: 0, max: 0, viewW: 0, thumbW: 0});

    // 自绘滚动条拖动，避免使用原生滚动条（会挤压宫格高度）
    const scrollbarPan = useMemo(() => PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
            dragStart.current = metrics.current.x;
        },
        onPanResponderMove: (_, gesture) => {
            const m = metrics.current;
            if (m.max <= 0 || m.viewW - m.thumbW <= 0) return;
            const next = Math.max(0, Math.min(m.max, dragStart.current + gesture.dx * (m.max / (m.viewW - m.thumbW))));
            scrollRef.current?.scrollTo({x: next, animated: false});
        },
    }), []);

    const cores = series
        .filter(s => s.name.startsWith('核心'))
        .sort((a, b) => coreIndexOf(a.name) - coreIndexOf(b.name));

    if (cores.length === 0) {
        return (
            <View style={{height, alignItems: 'center', justifyContent: 'center'}}>
                <Text className="text-xs text-gray-400">暂无数据</Text>
            </View>
        );
    }

    const tileWidth = windowWidth < 900 ? 112 : 132;
    const available = boxWidth > 0 ? boxWidth : Math.max(260, Math.min(windowWidth, 760) - 32);
    const maxColumns = Math.max(1, Math.floor((available + CORE_GAP) / (tileWidth + CORE_GAP)));
    // 行数由固定内容高度决定，并给底部滚动条留出空间，保证宫格底边不被遮挡
    const gridHeight = height - CORE_SCROLLBAR_H;
    const rows = Math.max(1, Math.floor((gridHeight + CORE_GAP) / (CORE_TILE_H + CORE_GAP)));

    const columns: ChartSeries[][] = [];
    for (let i = 0; i < cores.length; i += rows) {
        columns.push(cores.slice(i, i + rows));
    }

    const maxScroll = Math.max(0, contentWidth - viewWidth);
    const needScroll = maxScroll > 1;
    const thumbWidth = viewWidth > 0 && contentWidth > 0
        ? Math.min(viewWidth, Math.max(28, viewWidth * (viewWidth / contentWidth)))
        : 0;
    const thumbLeft = maxScroll > 0 && viewWidth > thumbWidth
        ? (scrollX / maxScroll) * (viewWidth - thumbWidth)
        : 0;
    metrics.current = {x: scrollX, max: maxScroll, viewW: viewWidth, thumbW: thumbWidth};

    return (
        <View
            onLayout={e => setBoxWidth(e.nativeEvent.layout.width)}
            style={{width: '100%', height}}
        >
            <ScrollView
                ref={scrollRef}
                horizontal
                style={{height: gridHeight}}
                showsHorizontalScrollIndicator={false}
                scrollEventThrottle={16}
                onScroll={e => setScrollX(e.nativeEvent.contentOffset.x)}
                onContentSizeChange={w => setContentWidth(w)}
                onLayout={e => setViewWidth(e.nativeEvent.layout.width)}
                contentContainerStyle={{flexDirection: 'row', alignItems: 'flex-start', gap: CORE_GAP}}
            >
                {columns.map((column, ci) => (
                    <View key={`col-${ci}`} style={{gap: CORE_GAP}}>
                        {column.map(s => <CoreTile key={s.name} series={s} width={tileWidth} />)}
                        {Array.from({length: rows - column.length}).map((_, i) => (
                            <View key={`empty-${ci}-${i}`} style={{width: tileWidth, height: CORE_TILE_H}} />
                        ))}
                    </View>
                ))}
            </ScrollView>

            {/* 自绘横向滚动条：绝对定位，不参与布局，也不会遮挡宫格 */}
            {needScroll && (
                <View style={{position: 'absolute', left: 0, right: 0, bottom: 0, height: CORE_SCROLLBAR_H, justifyContent: 'center'}}>
                    <View
                        {...scrollbarPan.panHandlers}
                        style={{height: 4, borderRadius: 2, backgroundColor: '#eef1f5', position: 'relative', overflow: 'hidden'}}
                    >
                        <View
                            style={{
                                position: 'absolute', left: thumbLeft, top: 0,
                                width: thumbWidth, height: 4, borderRadius: 2, backgroundColor: '#cbd5e1',
                            }}
                        />
                    </View>
                </View>
            )}
        </View>
    );
}

function CoreTile({series, width}: {series: ChartSeries; width: number}) {
    // 取最近 60 个采样点绘制趋势，纵轴固定 0-100%，各核心之间可直接比较
    const points = series.points.slice(-60);
    const current = points.length > 0 ? points[points.length - 1].value : 0;
    const chartWidth = width - 16;
    const chartHeight = 30;
    const {line, area} = buildSparkPath(points, chartWidth, chartHeight);

    return (
        <View
            style={{
                width, height: CORE_TILE_H, paddingHorizontal: 8, paddingVertical: 6,
                borderRadius: 8, borderWidth: 1, borderColor: '#eef2f7',
                backgroundColor: '#fafbfc', justifyContent: 'space-between',
            }}
        >
            <View style={{flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'}}>
                <Text style={{fontSize: 10, lineHeight: 14, color: '#64748b'}}>{series.name}</Text>
                <Text style={{fontSize: 11, lineHeight: 14, fontWeight: '600', color: '#1f2937'}}>
                    {current.toFixed(1)}%
                </Text>
            </View>
            <View style={{height: chartHeight}}>
                <Svg width="100%" height={chartHeight} viewBox={`0 0 ${chartWidth} ${chartHeight}`} preserveAspectRatio="none">
                    <SvgLine x1={0} y1={chartHeight / 2} x2={chartWidth} y2={chartHeight / 2} stroke="#e9edf3" strokeWidth={1} strokeDasharray="2 2" />
                    {area ? <SvgPath d={area} fill="#3b82f6" fillOpacity={0.14} /> : null}
                    {line ? <SvgPath d={line} stroke="#3b82f6" strokeWidth={1.4} fill="none" strokeLinejoin="round" strokeLinecap="round" /> : null}
                </Svg>
            </View>
        </View>
    );
}

function buildSparkPath(points: {ts: number; value: number}[], width: number, height: number): {line: string; area: string} {
    if (points.length === 0) return {line: '', area: ''};
    const values = points.map(p => Math.max(0, Math.min(100, p.value)));
    const step = values.length > 1 ? width / (values.length - 1) : width;
    const xy = values.map((v, i) => ({
        x: values.length > 1 ? i * step : 0,
        y: height - (v / 100) * height,
    }));

    if (xy.length === 1) {
        const y = xy[0].y.toFixed(1);
        return {
            line: `M 0 ${y} L ${width} ${y}`,
            area: `M 0 ${y} L ${width} ${y} L ${width} ${height} L 0 ${height} Z`,
        };
    }

    let line = `M ${xy[0].x.toFixed(1)} ${xy[0].y.toFixed(1)}`;
    for (let i = 1; i < xy.length; i++) {
        line += ` L ${xy[i].x.toFixed(1)} ${xy[i].y.toFixed(1)}`;
    }
    const area = `${line} L ${width} ${height} L 0 ${height} Z`;
    return {line, area};
}

// ===================== 硬盘标签 =====================
type DiskLayoutItem = IStaticInfo['disk']['layout'][number];

/** SMART 健康状态归一化 */
function smartHealth(d: DiskLayoutItem): {label: string; color: string} {
    const passed = d.smartData?.smart_status?.passed;
    if (passed === true) return {label: '正常', color: '#16a34a'};
    if (passed === false) return {label: '异常', color: '#dc2626'};
    const s = (d.smartStatus || '').toLowerCase();
    if (s === 'ok' || s === 'passed') return {label: '正常', color: '#16a34a'};
    if (s.includes('fail')) return {label: '异常', color: '#dc2626'};
    return {label: d.smartStatus || '未知', color: '#94a3b8'};
}

/** 表格列定义（flex 用于宽屏铺满，w 用于窄屏固定列宽 + 横向滚动） */
const SMART_COLUMNS: {label: string; flex: number; w: number}[] = [
    {label: '设备', flex: 1.2, w: 120},
    {label: '型号', flex: 1.8, w: 190},
    {label: '序列号', flex: 1.3, w: 140},
    {label: '容量', flex: 0.8, w: 80},
    {label: '类型', flex: 0.6, w: 60},
    {label: '接口', flex: 0.8, w: 80},
    {label: '健康', flex: 0.7, w: 70},
    {label: '温度', flex: 0.55, w: 60},
    {label: '通电时长', flex: 1.1, w: 110},
    {label: '循环次数', flex: 0.65, w: 70},
];
const SMART_TABLE_W = SMART_COLUMNS.reduce((a, c) => a + c.w, 0) + 24;

/** 单元格文本：单行省略；Web 悬停展示完整内容，移动端点击弹窗展示 */
function CellText({text, dim, className = 'text-gray-600', textStyle, onHover}: {
    text: string;
    dim: {flex?: number; width?: number};
    className?: string;
    textStyle?: any;
    onHover?: (t: string | null) => void;
}) {
    const [open, setOpen] = useState(false);
    const baseStyle = {minWidth: 0, paddingRight: 6, ...(dim.flex != null ? {flex: dim.flex} : {width: dim.width})} as any;
    const content = (
        <Typography className={className} style={[{fontSize: 12, lineHeight: 16}, textStyle]} numberOfLines={1}>{text}</Typography>
    );
    const [hover, setHover] = useState(false);
    if (Platform.OS === 'web') {
        return (
            <View
                style={{...baseStyle, position: 'relative'}}
                {...({onMouseEnter: () => setHover(true), onMouseLeave: () => setHover(false)} as any)}
            >
                {content}
                {hover && (
                    <View
                        pointerEvents="none"
                        style={{
                            position: 'absolute', bottom: '100%', left: 0, marginBottom: 6, zIndex: 80,
                            backgroundColor: '#0f172a', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4,
                            minWidth: 80, maxWidth: 360,
                        }}
                    >
                        <Typography style={{fontSize: 11, lineHeight: 15, color: '#ffffff'}}>{text}</Typography>
                    </View>
                )}
            </View>
        );
    }
    return (
        <Pressable style={baseStyle} onPress={() => setOpen(true)}>
            {content}
            <TextPopover text={text} visible={open} onClose={() => setOpen(false)} />
        </Pressable>
    );
}

/** 表格容器：宽屏铺满（不裁剪 tooltip），窄屏卡片内横向滚动 */
function TableContainer({scroll, minWidth, children}: {scroll: boolean; minWidth: number; children: React.ReactNode}) {
    if (!scroll) {
        return <View style={{width: '100%'}}>{children}</View>;
    }
    return (
        <ScrollView horizontal showsHorizontalScrollIndicator style={{width: '100%'}}>
            <View style={{width: minWidth, minWidth}}>{children}</View>
        </ScrollView>
    );
}

/** 移动端点击截断单元格时的完整内容弹窗 */
function TextPopover({text, visible, onClose}: {text: string; visible: boolean; onClose: () => void}) {
    return (
        <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
            <View style={{flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(15,23,42,0.35)', padding: 24}}>
                <View style={{width: '100%', maxWidth: 420, backgroundColor: '#ffffff', borderRadius: 12, padding: 16, gap: 10}}>
                    <Typography className="font-semibold text-gray-800" style={{fontSize: 14, lineHeight: 20}}>完整内容</Typography>
                    <Typography className="text-gray-600" style={{fontSize: 13, lineHeight: 20}}>{text}</Typography>
                    <Pressable
                        onPress={onClose}
                        style={{alignSelf: 'flex-end', paddingHorizontal: 14, paddingVertical: 7, borderRadius: 7, backgroundColor: '#eff6ff'}}
                    >
                        <Typography className="text-blue-600" style={{fontSize: 12, lineHeight: 16}}>关闭</Typography>
                    </Pressable>
                </View>
            </View>
        </Modal>
    );
}

function DiskTab({disk, staticInfo, diskHistory, twoColumn, refreshingSmart, smartRefreshError, onRefreshSmart}: {
    disk?: IDiskUsageInfo; staticInfo?: IStaticInfo;
    diskHistory: IHistoryResult | null; twoColumn: boolean;
    /** 手动刷新 SMART 进行中 */
    refreshingSmart: boolean;
    /** 手动刷新失败原因 */
    smartRefreshError: string | null;
    onRefreshSmart: () => void;
}) {
    const [detail, setDetail] = useState<DiskLayoutItem | null>(null);
    const [hoverTip, setHoverTip] = useState<string | null>(null);
    const {width} = useWindowDimensions();
    // 内部布局/表格只按实际屏幕宽度自适应，不受单列展示设置影响
    const compactScreen = width < 900;
    const layout = staticInfo?.disk?.layout ?? [];
    const perDisk = disk?.perDisk ?? [];

    /** 优先取该磁盘独立 IO，缺失时回退系统汇总（非 Linux 平台） */
    const rateOf = (d: DiskLayoutItem) => {
        const name = (d.device || '').replace('/dev/', '');
        const hit = perDisk.find(p => p.device === name || p.device === d.device);
        if (hit) return {read: hit.readRate, write: hit.writeRate, own: true};
        return {read: disk?.ioReadSec ?? 0, write: disk?.ioWriteSec ?? 0, own: false};
    };

    const baseName = (p?: string) => (p || '').replace(/\\/g, '/').split('/').filter(Boolean).pop() || '';

    /** 该物理磁盘关联的挂载点（通过块设备名匹配） */
    const mountsOf = (d: DiskLayoutItem): string[] => {
        const base = baseName(d.device);
        const blocks = staticInfo?.disk?.block ?? [];
        const mounts = blocks
            .filter(b => {
                const bn = baseName(b.name);
                const bd = baseName(b.device);
                return !!base && (bn === base || bd === base || bn.startsWith(base) || bd.startsWith(base));
            })
            .map(b => b.mount)
            .filter(Boolean);
        return Array.from(new Set(mounts));
    };

    /** 容量使用率曲线：优先该磁盘挂载点，缺失时回退全部挂载点 */
    const capacitySeriesOf = (d: DiskLayoutItem) => {
        const mounts = mountsOf(d);
        const own = toChartSeries(diskHistory, n => mounts.some(m => n === SeriesName.disk.fs(m)));
        if (own.length > 0) return own;
        return toChartSeries(diskHistory, n => n.startsWith('磁盘 ')).slice(0, 4);
    };

    /** IO 读写曲线：优先独立磁盘序列，缺失时回退系统汇总 */
    const ioSeriesOf = (d: DiskLayoutItem) => {
        const devName = baseName(d.device);
        const own = toChartSeries(
            diskHistory,
            n => n === SeriesName.disk.perDiskRead(devName) || n === SeriesName.disk.perDiskWrite(devName),
        );
        return own.length > 0
            ? own
            : toChartSeries(diskHistory, n => n === SeriesName.disk.readRate || n === SeriesName.disk.writeRate);
    };

    const colDim = (c: {flex: number; w: number}) => (compactScreen ? {width: c.w} : {flex: c.flex});

    return (
        <View className="gap-3">
            {/* 1. 每个硬盘两张实时卡片：左侧容量曲线卡，右侧 IO 曲线卡 */}
            {layout.map((d, i) => {
                const r = rateOf(d);
                // 卡片排列与宽度由展示模式决定；曲线高度只按屏幕宽度自适应
                const chartH = compactScreen ? 130 : 150;
                const cardW = twoColumn ? '49.5%' : '100%';
                return (
                    <View key={`${d.device}-${i}`} style={{flexDirection: twoColumn ? 'row' : 'column', gap: 12, justifyContent: 'space-between'}}>
                        {/* 容量使用率卡片 */}
                        <Card className="gap-2 p-4" style={{borderRadius: 12, width: cardW}}>
                            <View className="flex flex-row items-center gap-2 flex-wrap">
                                <HardDrive size={15} color="#0ea5e9" />
                                <Typography className="font-semibold text-gray-700" style={{fontSize: 14, lineHeight: 20}} numberOfLines={1}>
                                    {txt(d.name || d.device)}
                                </Typography>
                                <Typography className="text-gray-400" style={{fontSize: 11, lineHeight: 16}}>
                                    {formatBytes(d.size)} · {txt(d.type)}
                                </Typography>
                            </View>
                            <Typography className="text-gray-500" style={{fontSize: 11, lineHeight: 16}}>容量使用率</Typography>
                            <LineChart series={capacitySeriesOf(d)} height={chartH} unit="%" />
                        </Card>

                        {/* 读写 IO 卡片 */}
                        <Card className="gap-2 p-4" style={{borderRadius: 12, width: cardW}}>
                            <View className="flex flex-row items-center gap-2 flex-wrap">
                                <HardDrive size={15} color="#f59e0b" />
                                <Typography className="font-semibold text-gray-700" style={{fontSize: 14, lineHeight: 20}} numberOfLines={1}>
                                    {txt(d.name || d.device)} IO
                                </Typography>
                                {!r.own && <Typography className="text-gray-400" style={{fontSize: 10, lineHeight: 14}}>系统汇总</Typography>}
                            </View>
                            <Typography className="text-gray-500" style={{fontSize: 11, lineHeight: 16}}>读写 IO 速率</Typography>
                            <LineChart series={ioSeriesOf(d)} height={chartH} unit="MB/s" />
                        </Card>
                    </View>
                );
            })}

            {/* 2. 硬盘挂载点及容量 */}
            {disk && disk.fsSize.length > 0 && (
                <Card className="gap-2 p-4" style={{borderRadius: 12}}>
                    <View className="flex flex-row items-center gap-2">
                        <HardDrive size={15} color="#0ea5e9" />
                        <Typography className="font-semibold text-gray-800" style={{fontSize: 14, lineHeight: 20}}>硬盘挂载点及容量</Typography>
                    </View>
                    <Separator variant="thin" />
                    {disk.fsSize.map(f => (
                        <View key={f.mount} className="gap-1 py-1">
                            <View className="flex flex-row justify-between">
                                <Typography className="text-gray-600" style={{fontSize: 11}}>{f.mount} ({f.type})</Typography>
                                <Typography className="text-gray-500" style={{fontSize: 10}}>{f.use.toFixed(1)}% ({formatBytes(f.used)} / {formatBytes(f.size)})</Typography>
                            </View>
                            <ProgressBar percent={f.use} color={f.use > 90 ? '#ef4444' : f.use > 70 ? '#f59e0b' : '#3b82f6'} />
                        </View>
                    ))}
                </Card>
            )}
            {(!disk || disk.fsSize.length === 0) && (staticInfo?.disk?.block?.length ?? 0) > 0 && (
                <Card className="gap-2 p-4" style={{borderRadius: 12}}>
                    <View className="flex flex-row items-center gap-2">
                        <HardDrive size={15} color="#0ea5e9" />
                        <Typography className="font-semibold text-gray-800" style={{fontSize: 14, lineHeight: 20}}>硬盘挂载点及容量</Typography>
                    </View>
                    <Separator variant="thin" />
                    {staticInfo!.disk.block!.map((b, i) => (
                        <View key={b.name ?? b.identifier ?? i} className="flex flex-row items-center justify-between py-1">
                            <View className="flex flex-row items-center gap-1.5">
                                <HardDrive size={13} color="#64748b" />
                                <Typography className="text-gray-500" style={{fontSize: 10}}>{b.mount || b.name || b.identifier}</Typography>
                            </View>
                            <Typography className="font-medium text-gray-700" style={{fontSize: 11}}>
                                {b.size ? formatBytes(b.size) : '-'}{b.fsType ? ` · ${b.fsType}` : ''}
                            </Typography>
                        </View>
                    ))}
                </Card>
            )}

            {/* 3. SMART 信息表格：点击行打开侧边详情 */}
            <Card className="gap-2 p-4" style={{borderRadius: 12, position: 'relative', overflow: 'visible'}}>
                <View className="flex flex-row items-center justify-between" style={{gap: 8, flexWrap: 'wrap'}}>
                    <View className="flex flex-row items-center gap-2" style={{flexShrink: 1}}>
                        <Activity size={15} color="#0ea5e9" />
                        <Typography className="font-semibold text-gray-800" style={{fontSize: 13, lineHeight: 18}}>硬盘 SMART 信息</Typography>
                        {!compactScreen && (
                            <Typography className="text-gray-400" style={{fontSize: 11, lineHeight: 16}}>点击行查看详情</Typography>
                        )}
                    </View>
                    <View className="flex flex-row items-center" style={{gap: 8}}>
                        <Typography className="text-gray-400" style={{fontSize: 11, lineHeight: 16}}>
                            {staticInfo?.collectedAt ? `更新于 ${formatSmartTime(staticInfo.collectedAt)}` : 'SMART 尚未上报'}
                        </Typography>
                        <Pressable
                            onPress={onRefreshSmart}
                            disabled={refreshingSmart}
                            style={{
                                flexDirection: 'row', alignItems: 'center', gap: 4,
                                paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6,
                                backgroundColor: '#eff6ff', opacity: refreshingSmart ? 0.6 : 1,
                            }}
                        >
                            <RefreshCw size={11} color="#0ea5e9" />
                            <Typography className="text-blue-600" style={{fontSize: 11, lineHeight: 16}}>
                                {refreshingSmart ? '刷新中' : '刷新'}
                            </Typography>
                        </Pressable>
                    </View>
                </View>
                {smartRefreshError && (
                    <Typography className="text-red-500" style={{fontSize: 11, lineHeight: 16}} numberOfLines={2}>
                        SMART 刷新失败：{smartRefreshError}
                    </Typography>
                )}
                <Separator variant="thin" />
                {hoverTip && (
                    <View
                        pointerEvents="none"
                        style={{
                            position: 'absolute', left: 12, right: 12, top: 46, zIndex: 40,
                            backgroundColor: '#0f172a', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 5,
                        }}
                    >
                        <Typography style={{fontSize: 11, lineHeight: 16, color: '#ffffff'}}>{hoverTip}</Typography>
                    </View>
                )}
                {layout.length === 0 ? (
                    <Typography className="text-gray-400 py-2" style={{fontSize: 12, lineHeight: 16}}>暂无硬盘信息</Typography>
                ) : (
                    <TableContainer scroll={compactScreen} minWidth={SMART_TABLE_W}>
                        <View style={{width: '100%'}}>
                            <View className="flex flex-row items-center" style={{height: 30, backgroundColor: '#f8fafc', borderRadius: 6, paddingHorizontal: 8}}>
                                {SMART_COLUMNS.map(c => (
                                    <View key={c.label} style={{...colDim(c), minWidth: 0}}>
                                        <Typography className="text-gray-400" style={{fontSize: 12, lineHeight: 16}} numberOfLines={1}>{c.label}</Typography>
                                    </View>
                                ))}
                                <View style={{width: 16}} />
                            </View>
                        {layout.map((d, i) => {
                            const health = smartHealth(d);
                            return (
                                <Pressable
                                    key={`${d.device}-${i}`}
                                    onPress={() => setDetail(d)}
                                    className="flex flex-row items-center"
                                    style={{height: 36, paddingHorizontal: 8, borderBottomWidth: 1, borderBottomColor: '#f1f5f9'}}
                                >
                                    <CellText text={txt(d.device)} dim={colDim(SMART_COLUMNS[0])} onHover={setHoverTip} />
                                    <CellText text={txt(d.name || d.vendor)} dim={colDim(SMART_COLUMNS[1])} className="text-gray-700" onHover={setHoverTip} />
                                    <CellText text={txt(d.serialNum)} dim={colDim(SMART_COLUMNS[2])} onHover={setHoverTip} />
                                    <CellText text={formatBytes(d.size)} dim={colDim(SMART_COLUMNS[3])} onHover={setHoverTip} />
                                    <CellText text={txt(d.type)} dim={colDim(SMART_COLUMNS[4])} onHover={setHoverTip} />
                                    <CellText text={txt(d.interfaceType)} dim={colDim(SMART_COLUMNS[5])} onHover={setHoverTip} />
                                    <CellText
                                        text={health.label}
                                        dim={colDim(SMART_COLUMNS[6])}
                                        className="font-medium text-gray-600"
                                        textStyle={{color: health.color}}
                                        onHover={setHoverTip}
                                    />
                                    <CellText text={d.temperature != null ? `${d.temperature}℃` : '-'} dim={colDim(SMART_COLUMNS[7])} onHover={setHoverTip} />
                                    <CellText
                                        text={d.smartData?.power_on_time?.hours != null ? formatPowerOnHours(d.smartData.power_on_time.hours) : '-'}
                                        dim={colDim(SMART_COLUMNS[8])}
                                        onHover={setHoverTip}
                                    />
                                    <CellText
                                        text={d.smartData?.power_cycle_count != null ? String(d.smartData.power_cycle_count) : '-'}
                                        dim={colDim(SMART_COLUMNS[9])}
                                        onHover={setHoverTip}
                                    />
                                    <Pressable style={{width: 16, alignItems: 'flex-end'}} onPress={() => setDetail(d)}>
                                        <ChevronRight size={14} color="#94a3b8" />
                                    </Pressable>
                                </Pressable>
                            );
                        })}
                        </View>
                    </TableContainer>
                )}
            </Card>

            {detail && <SmartDrawer diskInfo={detail} onClose={() => setDetail(null)} />}
        </View>
    );
}

// ===================== 网络标签 =====================
const NET_COLUMNS: {label: string; flex: number; w: number}[] = [
    {label: '接口', flex: 1.1, w: 110},
    {label: '状态', flex: 0.7, w: 80},
    {label: 'IPv4', flex: 1.2, w: 130},
    {label: '子网掩码', flex: 1.1, w: 120},
    {label: 'IPv6', flex: 1.5, w: 170},
    {label: 'MAC', flex: 1.25, w: 140},
    {label: '速率', flex: 0.75, w: 80},
    {label: 'MTU', flex: 0.5, w: 60},
    {label: '双工', flex: 0.55, w: 60},
    {label: '类型', flex: 0.7, w: 80},
    {label: '默认', flex: 0.5, w: 60},
    {label: '虚拟', flex: 0.5, w: 56},
    {label: 'DHCP', flex: 0.5, w: 56},
    {label: 'DNS 后缀', flex: 1.1, w: 140},
];
const NET_TABLE_W = NET_COLUMNS.reduce((a, c) => a + c.w, 0);

function NetTab({net, staticInfo, netHistory, twoColumn}: {
    net?: INetworkUsageInfo[]; staticInfo?: IStaticInfo;
    netHistory: IHistoryResult | null; twoColumn: boolean;
}) {
    const live = net ?? [];
    const ifaces = (staticInfo?.network ?? []).filter(n => !n.internal);
    const [hoverTip, setHoverTip] = useState<string | null>(null);
    const {width} = useWindowDimensions();
    const compactScreen = width < 900;
    const colDim = (c: {flex: number; w: number}) => (compactScreen ? {width: c.w} : {flex: c.flex});

    // 表格行：优先使用静态信息，缺失时回退实时接口名
    const rows: string[][] = ifaces.length > 0
        ? ifaces.map(n => ([
            txt(n.iface), txt(n.operstate), txt(n.ip4), txt(n.ip4subnet), txt(n.ip6), txt(n.mac),
            n.speed ? `${n.speed} Mbps` : '-', txt(n.mtu), txt(n.duplex), txt(n.type),
            yesNo(n.default), yesNo(n.virtual), yesNo(n.dhcp), txt(n.dnsSuffix),
        ]))
        : live.map(n => ([
            txt(n.iface), txt(n.operstate), '-', '-', '-', '-', '-', '-', '-', '-', '-', '-', '-', '-',
        ]));

    return (
        <View className="gap-3">
            <Card className="gap-2 p-4" style={{borderRadius: 12, position: 'relative', overflow: 'visible'}}>
                <View className="flex flex-row items-center justify-between">
                    <View className="flex flex-row items-center gap-2">
                        <Network size={15} color="#0ea5e9" />
                        <Typography className="font-semibold text-gray-800" style={{fontSize: 13, lineHeight: 18}}>网络接口信息</Typography>
                    </View>
                    <Typography className="text-gray-400" style={{fontSize: 11, lineHeight: 16}}>{rows.length} 个接口</Typography>
                </View>
                <Separator variant="thin" />
                {hoverTip && (
                    <View
                        pointerEvents="none"
                        style={{
                            position: 'absolute', left: 12, right: 12, top: 46, zIndex: 40,
                            backgroundColor: '#0f172a', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 5,
                        }}
                    >
                        <Typography style={{fontSize: 11, lineHeight: 16, color: '#ffffff'}}>{hoverTip}</Typography>
                    </View>
                )}
                {rows.length === 0 ? (
                    <Typography className="text-gray-400 py-2" style={{fontSize: 12, lineHeight: 16}}>暂无网络接口信息</Typography>
                ) : (
                    <TableContainer scroll={compactScreen} minWidth={NET_TABLE_W}>
                        <View style={{width: '100%'}}>
                            <View className="flex flex-row items-center" style={{height: 30, backgroundColor: '#f8fafc', borderRadius: 6, paddingHorizontal: 8}}>
                                {NET_COLUMNS.map(c => (
                                    <View key={c.label} style={{...colDim(c), minWidth: 0}}>
                                        <Typography className="text-gray-400" style={{fontSize: 12, lineHeight: 16}} numberOfLines={1}>{c.label}</Typography>
                                    </View>
                                ))}
                            </View>
                            {rows.map((row, i) => (
                                <View
                                    key={`${row[0]}-${i}`}
                                    className="flex flex-row items-center"
                                    style={{height: 34, paddingHorizontal: 8, borderBottomWidth: 1, borderBottomColor: '#f1f5f9'}}
                                >
                                    {row.map((cell, j) => (
                                        <CellText
                                            key={j}
                                            text={cell}
                                            dim={colDim(NET_COLUMNS[j])}
                                            className={j === 0 ? 'font-medium text-gray-700' : 'text-gray-600'}
                                            onHover={setHoverTip}
                                        />
                                    ))}
                                </View>
                            ))}
                        </View>
                    </TableContainer>
                )}
            </Card>

            {/* 每个网口一张实时吞吐卡片 */}
            {live.length > 0 && (
                <View style={{flexDirection: 'row', flexWrap: 'wrap', rowGap: 12, justifyContent: 'space-between'}}>
                    {live.map(n => (
                        <ChartCard
                            key={n.iface}
                            title={n.iface}
                            unit="KB/s"
                            twoColumn={twoColumn}
                            icon={<Network size={15} color="#0ea5e9" />}
                            extra={
                                <View className="flex flex-row items-center" style={{gap: 10}}>
                                    <Typography className="text-gray-500" style={{fontSize: 10}}>↓ {formatByteRate(n.rxSec)}</Typography>
                                    <Typography className="text-gray-500" style={{fontSize: 10}}>↑ {formatByteRate(n.txSec)}</Typography>
                                </View>
                            }
                        >
                            <LineChart
                                series={toChartSeries(netHistory, name => name === SeriesName.net.rx(n.iface) || name === SeriesName.net.tx(n.iface))}
                                height={170}
                                unit="KB/s"
                            />
                        </ChartCard>
                    ))}
                </View>
            )}
        </View>
    );
}

// ===================== SMART 侧边详情抽屉 =====================
/** SMART 详情字段图标：按字段名映射，未命中时使用通用信息图标 */
const SMART_FIELD_ICONS: Record<string, typeof Info> = {
    设备: HardDrive,
    型号: Tag,
    厂商: Factory,
    序列号: Hash,
    固件: Microchip,
    容量: Database,
    类型: Layers,
    接口: Link,
    温度: Thermometer,
    'SMART 状态': ShieldCheck,
    当前温度: Thermometer,
    通电时间: Clock,
    通电次数: Power,
    错误日志条数: FileText,
    自检次数: Activity,
    自检错误数: TriangleAlert,
    关键警告: TriangleAlert,
    寿命消耗: Gauge,
    可用备用空间: Layers,
    介质错误: TriangleAlert,
    异常断电: Power,
    累计读取: Barcode,
    累计写入: Barcode,
};

function SmartDrawer({diskInfo, onClose}: {diskInfo: DiskLayoutItem; onClose: () => void}) {
    const sd = diskInfo.smartData;
    const attrs = sd?.ata_smart_attributes?.table ?? [];
    const nvme = sd?.nvme_smart_health_information_log;
    const selfTest = sd?.ata_smart_self_test_log?.standard;

    const basics: {k: string; v: string}[] = [
        {k: '设备', v: txt(diskInfo.device)},
        {k: '型号', v: txt(diskInfo.name)},
        {k: '厂商', v: txt(diskInfo.vendor)},
        {k: '序列号', v: txt(diskInfo.serialNum)},
        {k: '固件', v: txt(diskInfo.firmwareRevision)},
        {k: '容量', v: formatBytes(diskInfo.size)},
        {k: '类型', v: txt(diskInfo.type)},
        {k: '接口', v: txt(diskInfo.interfaceType)},
        {k: '温度', v: diskInfo.temperature != null ? `${diskInfo.temperature}℃` : '-'},
    ];

    const diag: {k: string; v: string}[] = [];
    if (sd) {
        diag.push({k: 'SMART 状态', v: sd.smart_status?.passed ? '通过' : '异常'});
        if (sd.temperature?.current != null) diag.push({k: '当前温度', v: `${sd.temperature.current}℃`});
        if (sd.power_on_time?.hours != null) diag.push({k: '通电时间', v: formatPowerOnHours(sd.power_on_time.hours)});
        if (sd.power_cycle_count != null) diag.push({k: '通电次数', v: String(sd.power_cycle_count)});
        if (sd.ata_smart_error_log?.summary) diag.push({k: '错误日志条数', v: String(sd.ata_smart_error_log.summary.count ?? 0)});
        if (selfTest) {
            diag.push({k: '自检次数', v: String(selfTest.count ?? 0)});
            diag.push({k: '自检错误数', v: `${selfTest.error_count_total ?? 0}（过期 ${selfTest.error_count_outdated ?? 0}）`});
        }
        if (nvme) {
            if (nvme.critical_warning != null) diag.push({k: '关键警告', v: String(nvme.critical_warning)});
            if (nvme.percentage_used != null) diag.push({k: '寿命消耗', v: `${nvme.percentage_used}%`});
            if (nvme.available_spare != null) diag.push({k: '可用备用空间', v: `${nvme.available_spare}%`});
            if (nvme.media_errors != null) diag.push({k: '介质错误', v: String(nvme.media_errors)});
            if (nvme.unsafe_shutdowns != null) diag.push({k: '异常断电', v: String(nvme.unsafe_shutdowns)});
            if (nvme.num_err_log_entries != null) diag.push({k: '错误日志条数', v: String(nvme.num_err_log_entries)});
            if (nvme.data_units_read != null) diag.push({k: '累计读取', v: `${nvme.data_units_read} 单位`});
            if (nvme.data_units_written != null) diag.push({k: '累计写入', v: `${nvme.data_units_written} 单位`});
        }
    }

    return (
        <Modal visible transparent animationType="fade" onRequestClose={onClose}>
            <View style={{flex: 1, alignItems: 'center', justifyContent: 'center'}}>
                <Pressable
                    onPress={onClose}
                    style={{position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(15,23,42,0.35)'}}
                />
                <View
                    style={Platform.OS === 'web' ? {
                        // Web：沿用右侧抽屉，占满高度
                        position: 'absolute', top: 0, right: 0, bottom: 0,
                        width: '100%', maxWidth: 560, backgroundColor: '#ffffff',
                        borderTopLeftRadius: 14, borderBottomLeftRadius: 14,
                        shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 18, shadowOffset: {width: -4, height: 0},
                    } : {
                        // App：改为居中弹出模态框，避免占满全高延伸到状态栏
                        width: '92%', maxWidth: 560, maxHeight: '85%',
                        backgroundColor: '#ffffff', borderRadius: 14, overflow: 'hidden',
                        shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 20, shadowOffset: {width: 0, height: 8},
                        elevation: 8,
                    }}
                >
                    <View
                        className="flex flex-row items-center justify-between px-5"
                        style={{height: 56, borderBottomWidth: 1, borderBottomColor: '#eef0f3'}}
                    >
                        <View style={{flex: 1}}>
                            <Typography className="text-[14px] font-semibold text-gray-800" numberOfLines={1}>
                                {txt(diskInfo.name || diskInfo.device)}
                            </Typography>
                            <Typography className="text-[10px] text-gray-400">SMART 详情</Typography>
                        </View>
                        <Pressable onPress={onClose} style={{padding: 6}}>
                            <X size={18} color="#64748b" />
                        </Pressable>
                    </View>

                    <ScrollView
                        className="flex-1"
                        contentContainerStyle={{padding: 16, gap: 18}}
                        showsVerticalScrollIndicator={false}
                    >
                        <DrawerSection title="基本信息">
                            <KeyValueGrid items={basics} cols={2} />
                        </DrawerSection>

                        <DrawerSection title="诊断信息">
                            {sd ? <KeyValueGrid items={diag} cols={2} /> : (
                                <Typography className="text-gray-400" style={{fontSize: 13, lineHeight: 18}}>
                                    未采集到 SMART 原始数据（需在 agent 主机安装 smartmontools）
                                </Typography>
                            )}
                        </DrawerSection>

                        {attrs.length > 0 && (
                            <DrawerSection title={`SMART 属性（${attrs.length}）`}>
                                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{width: '100%'}}>
                                    <View style={{minWidth: 570}}>
                                        <View className="flex flex-row items-center" style={{height: 32, backgroundColor: '#f8fafc', borderRadius: 6, paddingHorizontal: 8}}>
                                            {[['ID', 40], ['属性', 190], ['当前', 60], ['最差', 60], ['阈值', 60], ['原始值', 160]].map(([l, w]) => (
                                                <View key={String(l)} style={{width: Number(w)}}>
                                                    <Typography className="text-[11px] text-gray-400">{l}</Typography>
                                                </View>
                                            ))}
                                        </View>
                                        {attrs.map(a => (
                                            <View
                                                key={`${a.id}-${a.name}`}
                                                className="flex flex-row items-center"
                                                style={{height: 32, paddingHorizontal: 8, borderBottomWidth: 1, borderBottomColor: '#f1f5f9'}}
                                            >
                                                <View style={{width: 40}}><Typography className="text-gray-500" style={{fontSize: 12}}>{a.id}</Typography></View>
                                                <View style={{width: 190, paddingRight: 8}}><Typography className="text-gray-700" style={{fontSize: 12}} numberOfLines={1}>{a.name}</Typography></View>
                                                <View style={{width: 60}}><Typography className="text-gray-600" style={{fontSize: 12}}>{a.value}</Typography></View>
                                                <View style={{width: 60}}><Typography className="text-gray-600" style={{fontSize: 12}}>{a.worst}</Typography></View>
                                                <View style={{width: 60}}><Typography className="text-gray-600" style={{fontSize: 12}}>{a.thresh}</Typography></View>
                                                <View style={{width: 160, paddingRight: 8}}><Typography className="text-gray-600" style={{fontSize: 12}} numberOfLines={1}>{a.raw?.string ?? a.raw?.value ?? '-'}</Typography></View>
                                            </View>
                                        ))}
                                    </View>
                                </ScrollView>
                            </DrawerSection>
                        )}

                        {selfTest && (selfTest.table?.length ?? 0) > 0 && (
                            <DrawerSection title="自检记录">
                                {selfTest.table.map((t, i) => (
                                    <View key={i} className="flex flex-row items-center justify-between" style={{height: 32, borderBottomWidth: 1, borderBottomColor: '#f1f5f9'}}>
                                        <Typography className="text-gray-700" style={{fontSize: 12}}>{t.type?.string ?? '-'}</Typography>
                                        <Typography className="text-gray-500" style={{fontSize: 12}}>{t.status?.string ?? '-'}</Typography>
                                        <Typography className="text-gray-500" style={{fontSize: 12}}>{t.lifetime_hours != null ? `${t.lifetime_hours} 小时` : '-'}</Typography>
                                    </View>
                                ))}
                            </DrawerSection>
                        )}

                        <DrawerSection title="SMART 原始输出">
                            <ScrollView nestedScrollEnabled style={{maxHeight: 260, backgroundColor: '#f8fafc', borderRadius: 8, padding: 10}}>
                                <Text style={{fontFamily: 'monospace', fontSize: 11, color: '#475569'}}>
                                    {sd ? JSON.stringify(sd, null, 2) : '未采集到 SMART 原始数据'}
                                </Text>
                            </ScrollView>
                        </DrawerSection>
                    </ScrollView>
                </View>
            </View>
        </Modal>
    );
}

function DrawerSection({title, children}: {title: string; children: React.ReactNode}) {
    return (
        <View style={{gap: 8}}>
            <Typography className="font-semibold text-gray-700" style={{fontSize: 14, lineHeight: 20}}>{title}</Typography>
            {children}
        </View>
    );
}

function KeyValueGrid({items, cols}: {items: {k: string; v: string}[]; cols: number}) {
    return (
        <View style={{flexDirection: 'row', flexWrap: 'wrap'}}>
            {items.map(it => {
                const Icon = SMART_FIELD_ICONS[it.k] ?? Info;
                return (
                    <View key={it.k} style={{width: `${100 / cols}%`, paddingVertical: 6, paddingRight: 8}}>
                        <View className="flex flex-row items-center" style={{gap: 4}}>
                            <Icon size={13} color="#94a3b8" />
                            <Typography className="text-gray-400" style={{fontSize: 12, lineHeight: 16}} numberOfLines={1}>{it.k}</Typography>
                        </View>
                        <Typography className="font-medium text-gray-800" style={{fontSize: 14, lineHeight: 20}} numberOfLines={2}>{it.v}</Typography>
                    </View>
                );
            })}
        </View>
    );
}

// ===================== Docker 标签 =====================
/** Docker 容器表格列：宽屏按 flex 铺满，窄屏按 w 固定宽度 + 横向滚动 */
const DOCKER_COLUMNS: {label: string; flex: number; w: number}[] = [
    {label: '容器', flex: 1.7, w: 170},
    {label: '状态', flex: 0.8, w: 90},
    {label: '镜像', flex: 1.9, w: 190},
    {label: 'CPU', flex: 0.6, w: 70},
    {label: '内存', flex: 1.0, w: 105},
    {label: '内存%', flex: 0.6, w: 70},
    {label: '网络↓', flex: 0.8, w: 85},
    {label: '网络↑', flex: 0.8, w: 85},
    {label: '累计↓', flex: 0.85, w: 90},
    {label: '累计↑', flex: 0.85, w: 90},
    {label: '操作', flex: 0.6, w: 56},
];
const DOCKER_TABLE_W = DOCKER_COLUMNS.reduce((a, c) => a + c.w, 0);

/** 容器状态配色：运行绿、暂停橙、重启蓝、其余灰 */
function dockerStateColor(state: string): string {
    const s = (state || '').toLowerCase();
    if (s === 'running') return '#16a34a';
    if (s === 'paused') return '#d97706';
    if (s === 'restarting') return '#2563eb';
    return '#94a3b8';
}

function DockerTab({agentId, docker, containers, twoColumn}: {
    agentId: number;
    docker?: IDockerServiceInfo; containers?: IDockerContainerInfo[]; twoColumn: boolean;
}) {
    // hook 必须在条件返回之前调用
    const {width, height} = useWindowDimensions();
    const compactScreen = width < 900;
    const colDim = (c: {flex: number; w: number}) => (compactScreen ? {width: c.w} : {flex: c.flex});

    /** 三点操作菜单、二次确认、inspect 详情 */
    const [menu, setMenu] = useState<{container: IDockerContainerInfo; rect: ActionMenuRect} | null>(null);
    const [confirmAction, setConfirmAction] = useState<{kind: 'stop' | 'restart'; container: IDockerContainerInfo} | null>(null);
    const [inspectTarget, setInspectTarget] = useState<IDockerContainerInfo | null>(null);
    const [inspectText, setInspectText] = useState('');
    const [inspectError, setInspectError] = useState<string | null>(null);
    const [inspectLoading, setInspectLoading] = useState(false);

    /** 执行容器启停/重启 */
    const runContainerAction = async (kind: 'start' | 'stop' | 'restart', c: IDockerContainerInfo) => {
        const labels = {start: '运行', stop: '停止', restart: '重启'} as const;
        try {
            const res = kind === 'start'
                ? await RestHub.startAgentContainer(agentId, c.id)
                : kind === 'stop'
                    ? await RestHub.stopAgentContainer(agentId, c.id)
                    : await RestHub.restartAgentContainer(agentId, c.id);
            if (res.isOk()) {
                MessageHub.emitNotifier('info', `${labels[kind]}指令已下发：${c.name}`);
            } else {
                MessageHub.emitNotifier('error', res.msg || `${labels[kind]}容器失败`);
            }
        } catch (e: any) {
            MessageHub.emitNotifier('error', e?.message || `${labels[kind]}容器失败`);
        }
    };

    /** 拉取容器 inspect 原始信息，以 JSON 代码风格展示 */
    const openInspect = async (c: IDockerContainerInfo) => {
        setInspectTarget(c);
        setInspectText('');
        setInspectError(null);
        setInspectLoading(true);
        try {
            const res = await RestHub.getAgentContainerInspect(agentId, c.id);
            if (res.isOk() && res.data) {
                setInspectText(JSON.stringify(res.data, null, 2));
            } else {
                setInspectError(res.msg || '读取容器详情失败');
            }
        } catch (e: any) {
            setInspectError(e?.message || '读取容器详情失败');
        } finally {
            setInspectLoading(false);
        }
    };

    if (!docker) {
        return <View className="py-8 items-center"><Typography className="text-sm text-gray-400">Docker 监控未启用</Typography></View>;
    }
    return (
        <View className="gap-3">
            <View style={{flexDirection: 'row', flexWrap: 'wrap', rowGap: 12, justifyContent: 'space-between'}}>
                <InfoCard icon={<Container size={18} color="#8b5cf6" />} color="#8b5cf6" title="Docker 服务"
                    subtitle={!docker.installed ? '未安装' : docker.connected ? docker.stats.version : '未连接'}
                    items={[
                        {k: '连接方式', v: docker.connectionType},
                        {k: '状态', v: !docker.installed ? '未安装' : docker.connected ? '已连接' : '未连接'},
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
                    <View className="flex flex-row items-center gap-2">
                        <Container size={15} color="#8b5cf6" />
                        <Typography className="font-semibold text-gray-800" style={{fontSize: 14, lineHeight: 20}}>容器列表（{containers.length}）</Typography>
                        {compactScreen && (
                            <Typography className="text-gray-400" style={{fontSize: 10, lineHeight: 14}}>左右滑动查看</Typography>
                        )}
                    </View>
                    <Separator variant="thin" />
                    <TableContainer scroll={compactScreen} minWidth={DOCKER_TABLE_W}>
                        <View style={{width: '100%'}}>
                            <View className="flex flex-row items-center" style={{height: 30, backgroundColor: '#f8fafc', borderRadius: 6, paddingHorizontal: 8}}>
                                {DOCKER_COLUMNS.map((c, i) => (
                                    <View
                                        key={c.label}
                                        style={{...colDim(c), minWidth: 0, alignItems: i === DOCKER_COLUMNS.length - 1 ? 'flex-end' : 'flex-start'}}
                                    >
                                        <Typography className="text-gray-400" style={{fontSize: 12, lineHeight: 16}} numberOfLines={1}>{c.label}</Typography>
                                    </View>
                                ))}
                            </View>
                            {containers.map((c, i) => {
                                const u = c.usage;
                                return (
                                    <View
                                        key={`${c.id}-${i}`}
                                        className="flex flex-row items-center"
                                        style={{height: 36, paddingHorizontal: 8, borderBottomWidth: 1, borderBottomColor: '#f1f5f9'}}
                                    >
                                        <CellText text={c.name} dim={colDim(DOCKER_COLUMNS[0])} className="font-medium text-gray-700" />
                                        <View style={{...colDim(DOCKER_COLUMNS[1]), minWidth: 0, paddingRight: 6}}>
                                            <Typography
                                                className="font-medium"
                                                style={{fontSize: 12, lineHeight: 16, color: dockerStateColor(c.state)}}
                                                numberOfLines={1}
                                            >
                                                {c.state || '-'}
                                            </Typography>
                                        </View>
                                        <CellText text={c.image} dim={colDim(DOCKER_COLUMNS[2])} className="text-gray-500" />
                                        <CellText text={u ? `${u.cpuPercent.toFixed(1)}%` : '-'} dim={colDim(DOCKER_COLUMNS[3])} />
                                        <CellText text={u ? formatBytes(u.memUsage) : '-'} dim={colDim(DOCKER_COLUMNS[4])} />
                                        <CellText text={u ? `${u.memPercent.toFixed(1)}%` : '-'} dim={colDim(DOCKER_COLUMNS[5])} />
                                        <CellText text={u ? formatByteRate(u.netRx) : '-'} dim={colDim(DOCKER_COLUMNS[6])} />
                                        <CellText text={u ? formatByteRate(u.netTx) : '-'} dim={colDim(DOCKER_COLUMNS[7])} />
                                        <CellText text={u?.netRxTotal != null ? formatBytes(u.netRxTotal) : '-'} dim={colDim(DOCKER_COLUMNS[8])} />
                                        <CellText text={u?.netTxTotal != null ? formatBytes(u.netTxTotal) : '-'} dim={colDim(DOCKER_COLUMNS[9])} />
                                        <View style={{...colDim(DOCKER_COLUMNS[10]), minWidth: 0, alignItems: 'flex-end'}}>
                                            <RowMenuButton onOpen={rect => setMenu({container: c, rect})} />
                                        </View>
                                    </View>
                                );
                            })}
                        </View>
                    </TableContainer>
                </Card>
            )}

            {/* 容器操作菜单（按「…」按钮位置弹出） */}
            <ActionMenu
                rect={menu?.rect ?? null}
                items={menu ? [
                    {label: '运行', icon: <Play size={14} color="#16a34a" />, color: '#334155', onPress: () => void runContainerAction('start', menu.container)},
                    {label: '停止', icon: <Square size={14} color="#dc2626" />, color: '#334155', onPress: () => setConfirmAction({kind: 'stop', container: menu.container})},
                    {label: '重启', icon: <RefreshCw size={14} color="#2563eb" />, color: '#334155', onPress: () => setConfirmAction({kind: 'restart', container: menu.container})},
                    {label: '查看详情', icon: <FileText size={14} color="#475569" />, color: '#334155', dividerBefore: true, onPress: () => void openInspect(menu.container)},
                ] : []}
                windowWidth={width}
                windowHeight={height}
                onClose={() => setMenu(null)}
            />

            {/* 停止/重启容器二次确认 */}
            <Modal visible={!!confirmAction} transparent animationType="fade" statusBarTranslucent onRequestClose={() => setConfirmAction(null)}>
                <View style={{flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(15,23,42,0.35)', padding: 24}}>
                    <View style={{width: '100%', maxWidth: 380, backgroundColor: '#ffffff', borderRadius: 12, padding: 16, gap: 12}}>
                        <Typography className="font-semibold text-gray-800" style={{fontSize: 14, lineHeight: 20}}>
                            {confirmAction?.kind === 'stop' ? '停止容器' : '重启容器'}
                        </Typography>
                        <Typography className="text-gray-500" style={{fontSize: 12, lineHeight: 18}}>
                            确定要{confirmAction?.kind === 'stop' ? '停止' : '重启'}容器「{confirmAction?.container.name}」吗？该操作会立即影响正在运行的业务。
                        </Typography>
                        <View className="flex flex-row justify-end gap-2">
                            <Pressable onPress={() => setConfirmAction(null)} style={{paddingHorizontal: 14, paddingVertical: 7, borderRadius: 7, backgroundColor: '#f2f3f5'}}>
                                <Typography className="text-gray-500" style={{fontSize: 12}}>取消</Typography>
                            </Pressable>
                            <Pressable
                                onPress={() => {
                                    const task = confirmAction;
                                    setConfirmAction(null);
                                    if (task) void runContainerAction(task.kind, task.container);
                                }}
                                style={{paddingHorizontal: 14, paddingVertical: 7, borderRadius: 7, backgroundColor: '#ef4444'}}
                            >
                                <Typography className="font-medium text-white" style={{fontSize: 12}}>确定</Typography>
                            </Pressable>
                        </View>
                    </View>
                </View>
            </Modal>

            {/* 容器 inspect 详情：代码风格 JSON */}
            <Modal visible={!!inspectTarget} transparent animationType="fade" statusBarTranslucent onRequestClose={() => setInspectTarget(null)}>
                <View style={{flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(15,23,42,0.45)', padding: 16}}>
                    <View style={{width: '100%', maxWidth: 820, maxHeight: '88%', backgroundColor: '#ffffff', borderRadius: 12, overflow: 'hidden'}}>
                        <View
                            className="flex flex-row items-center justify-between"
                            style={{height: 52, paddingHorizontal: 16, borderBottomWidth: 1, borderBottomColor: '#eef0f3'}}
                        >
                            <View style={{flex: 1}}>
                                <Typography className="font-semibold text-gray-800" style={{fontSize: 14, lineHeight: 20}} numberOfLines={1}>
                                    {inspectTarget?.name}
                                </Typography>
                                <Typography className="text-gray-400" style={{fontSize: 10, lineHeight: 14}}>容器 inspect 详情</Typography>
                            </View>
                            <Pressable onPress={() => setInspectTarget(null)} style={{padding: 6}}>
                                <X size={18} color="#64748b" />
                            </Pressable>
                        </View>
                        <ScrollView style={{flexGrow: 0}} contentContainerStyle={{padding: 12}}>
                            {inspectLoading ? (
                                <Typography className="text-gray-400" style={{fontSize: 12, paddingVertical: 16}}>加载中…</Typography>
                            ) : inspectError ? (
                                <Typography className="text-red-500" style={{fontSize: 12, lineHeight: 18}}>{inspectError}</Typography>
                            ) : (
                                <View style={{backgroundColor: '#0f172a', borderRadius: 8, padding: 12}}>
                                    <Text style={{fontFamily: 'monospace', fontSize: 11, lineHeight: 16, color: '#e2e8f0'}}>
                                        {inspectText}
                                    </Text>
                                </View>
                            )}
                        </ScrollView>
                    </View>
                </View>
            </Modal>
        </View>
    );
}

function ChartCard({title, unit, twoColumn, extra, icon, children}: {
    title: string; unit?: string; twoColumn: boolean; extra?: React.ReactNode; icon?: React.ReactNode; children: React.ReactNode;
}) {
    const [hovered, setHovered] = useState(false);
    return (
        <View
            style={{width: twoColumn ? '49.5%' : '100%', zIndex: hovered ? 20 : 1, overflow: 'visible'}}
            {...({onMouseEnter: () => setHovered(true), onMouseLeave: () => setHovered(false)} as any)}
        >
            <Card className="gap-1.5 p-4" style={{borderRadius: 12, overflow: 'visible'}}>
                <View className="flex-row items-center justify-between">
                    <View className="flex-row items-center" style={{gap: 8, flex: 1}}>
                        {icon}
                        <Typography className="font-semibold text-gray-800" style={{fontSize: 14, lineHeight: 20}}>{title}</Typography>
                        {extra}
                    </View>
                    {unit ? <Typography className="text-gray-400" style={{fontSize: 10, lineHeight: 14}}>{unit}</Typography> : null}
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
