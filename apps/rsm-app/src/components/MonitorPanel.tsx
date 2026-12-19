import React, {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {Animated, Modal, PanResponder, Platform, Pressable, ScrollView, Text, useWindowDimensions, View} from "react-native";
import {Card, Separator, Typography} from "heroui-native";
import {
    IDockerContainerInfo, IDockerServiceInfo, IDiskUsageInfo, IMemUsageInfo,
    IMonitorSnapshot, INetworkUsageInfo, IStaticInfo,
    ICpuUsageInfo, IHistoryResult, SeriesName,
    formatBytes, formatByteRate, formatDateTime, formatMegabytes, formatLinkSpeed,
} from "@rsm/shared-all";
import LineChart, {ChartSeries} from "@/components/LineChart";
import CellTooltip from "@/components/CellTooltip";
import {ActionMenu, RowMenuButton, type ActionMenuRect} from "@/components/ActionMenu";
import {ConfirmDialog} from "@/components/ConfirmDialog";
import Svg, {Line as SvgLine, Path as SvgPath} from "react-native-svg";
import {RestHub} from "@/rest";
import {MessageHub} from "@/util";
import {deviceBaseName, ownMountsOf} from "@/util/diskOwnership";
import type {AnchorRect} from "@/util/tooltipPosition";
import {DAY_MS, useMonitorHistory} from "@/hooks/useMonitorHistory";
import {useMonitorWindow} from "@/hooks/useMonitorWindow";
import {useSettings} from "@/hooks/useSettings";
import {translateSeriesName} from "@/i18n";
import {useAppTheme, type AppPalette} from "@/theme/useAppTheme";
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

type Translate = (key: string, params?: Record<string, string | number>) => string;

function usePanel() {
    const {t, settings} = useSettings();
    const {colors} = useAppTheme();
    return {t, lang: settings.language, settings, colors};
}

function yesNo(v: boolean | null | undefined, t: Translate): string {
    return v == null ? '-' : v ? t('是') : t('否');
}

/** SMART 上报时间：精确到秒，便于确认手动刷新是否已生效 */
function formatSmartTime(ts: number): string {
    return `${formatDateTime(ts)}:${String(new Date(ts).getSeconds()).padStart(2, '0')}`;
}

/** 通电时长友好展示：小时 -> x 年 x 天 x 小时（1 年按 365 天） */
function formatPowerOnHours(hours: number, t: Translate): string {
    if (!Number.isFinite(hours) || hours < 0) return '-';
    const total = Math.floor(hours);
    const years = Math.floor(total / (365 * 24));
    const days = Math.floor((total % (365 * 24)) / 24);
    const rest = total % 24;
    const parts: string[] = [];
    if (years > 0) parts.push(t('{years} 年', {years}));
    if (days > 0) parts.push(t('{days} 天', {days}));
    if (rest > 0 || parts.length === 0) parts.push(t('{hours} 小时', {hours: rest}));
    return parts.join(' ');
}

/** 启动时长：与共享格式化保持相同的天/小时/分粒度 */
function formatUptimeLocalized(seconds: number | undefined, t: Translate): string {
    if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return '-';
    const days = Math.floor(seconds / 86400);
    const hours = Math.floor((seconds % 86400) / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    if (days > 0) return `${t('{days} 天', {days})} ${t('{hours} 小时', {hours})}`;
    if (hours > 0) return `${t('{hours} 小时', {hours})} ${t('{minutes} 分', {minutes})}`;
    return t('{minutes} 分', {minutes});
}

interface Props {
    agentId: number;
}

export default function MonitorPanel({agentId}: Props) {
    const {width} = useWindowDimensions();
    const {t, settings} = usePanel();
    // 单列设置下所有卡片占满整行；双列在宽屏下生效，窄屏仍自动单列
    const twoColumn = settings.overviewColumns !== 'single' && width >= 900;

    const [tab, setTab] = useState<TabKey>('basic');
    const {option, customRange, setChartsVisible} = useMonitorWindow();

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
                setSmartRefreshError(res.msg ? t(res.msg) : t('请确认客户端已启动并升级到最新版本'));
                return;
            }
            const target = res.data.collectedAt;
            // agent 采集完成后会立即上送一次，这里轮询等待 manager 缓存更新到新时间戳
            for (let i = 0; i < 8; i++) {
                const snap = await refreshLatest();
                if (snap && (snap.staticInfo?.collectedAt ?? 0) >= target) return;
                await new Promise(r => setTimeout(r, 700));
            }
            setSmartRefreshError(t('刷新超时，请稍后重试'));
        } catch (e: any) {
            setSmartRefreshError(e?.message ? t(e.message) : t('刷新失败'));
        } finally {
            setRefreshingSmart(false);
        }
    }, [agentId, refreshLatest, refreshingSmart, t]);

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
    const {colors} = usePanel();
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
                    <ChevronLeft size={15} color={colors.textMuted} />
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
                    <ChevronRight size={15} color={colors.textMuted} />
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
    const {t, colors} = usePanel();
    const compact = width < 900;

    // 实时指标：图标 + 文字，无背景色；Docker 未启用时不展示
    const live = [
        {icon: <Cpu size={14} color="#3b82f6" />, label: 'CPU', value: snapshot ? `${snapshot.cpu.load.toFixed(1)}%` : '-'},
        {icon: <MemoryStick size={14} color="#22c55e" />, label: t('内存'), value: snapshot ? `${snapshot.mem.usagePercent.toFixed(1)}%` : '-'},
        {icon: <Network size={14} color="#f59e0b" />, label: t('网络'), value: snapshot ? `↓${formatByteRate(rx)} ↑${formatByteRate(tx)}` : '-'},
        ...(docker?.enabled
            ? [{
                icon: <Container size={14} color="#8b5cf6" />,
                label: 'Docker',
                value: !docker.installed ? t('未安装')
                    : docker.connected ? `${docker.stats.containersRunning}/${docker.stats.containers}` : t('未连接'),
            }]
            : []),
    ];

    // 静态概要：单行内联展示，CPU 品牌与线程数合并为一项
    const items: {icon: React.ReactNode; label: string; value: string}[] = [
        {icon: <Network size={14} color={colors.textMuted} />, label: t('IP 地址'), value: txt(ip)},
        {icon: <Monitor size={14} color={colors.textMuted} />, label: t('系统'), value: os ? `${os.distro} ${os.release}` : '-'},
        {icon: <CircuitBoard size={14} color={colors.textMuted} />, label: t('架构'), value: txt(os?.arch)},
        {icon: <Cpu size={14} color={colors.textMuted} />, label: 'CPU', value: cpu ? t('{brand}（{cores} 线程）', {brand: cpu.brand, cores: cpu.cores}) : '-'},
        {
            icon: <MemoryStick size={14} color={colors.textMuted} />, label: t('内存'),
            value: memTotal > 0
                ? `${formatBytes(memTotal)}${memType ? ' · ' + memType : ''}`
                : (snapshot ? formatBytes(snapshot.mem.total) : '-'),
        },
        {icon: <Timer size={14} color={colors.textMuted} />, label: t('启动时长'), value: formatUptimeLocalized(snapshot?.uptime, t)},
    ];

    const renderLive = () => live.map(l => (
        <View key={l.label} className="flex flex-row items-center" style={{gap: 4}}>
            {l.icon}
            <Typography style={{fontSize: 10, lineHeight: 14, color: colors.textMuted}}>{l.label}</Typography>
            <Typography className="font-semibold" style={{fontSize: 11, lineHeight: 14, color: colors.textSecondary}}>{l.value}</Typography>
        </View>
    ));

    const renderItems = () => items.map((it, i) => (
        <View key={it.label} className="flex flex-row items-center" style={{gap: 8}}>
            {i > 0 && <View style={{width: 1, height: 14, backgroundColor: colors.divider}} />}
            <View className="flex flex-row items-center" style={{gap: 4}}>
                {it.icon}
                <Typography style={{fontSize: 11, lineHeight: 14, color: colors.textMuted}}>{it.label}</Typography>
                <Typography numberOfLines={1} style={{fontSize: 12, lineHeight: 14, maxWidth: compact ? 320 : 220, color: colors.textSecondary}}>
                    {it.value}
                </Typography>
            </View>
        </View>
    ));

    return (
        <Card className="p-3 mt-2" style={{borderRadius: 12, backgroundColor: colors.card}}>
            <View style={{gap: 8}}>
                {/* 第一行：主机名 + 实时指标 */}
                <View className="flex flex-row items-center" style={{flexWrap: 'wrap', columnGap: 8, rowGap: 6}}>
                    <View style={{width: 26, height: 26, borderRadius: 8, backgroundColor: colors.primarySoftAlt, alignItems: 'center', justifyContent: 'center'}}>
                        <Server size={14} color={colors.primary} />
                    </View>
                    <Typography className="font-semibold" style={{fontSize: 13, lineHeight: 18, color: colors.text}} numberOfLines={1}>{txt(os?.hostname)}</Typography>
                    {compact ? (
                        <>
                            {loadingHistory && <Typography style={{fontSize: 10, lineHeight: 14, color: colors.textMuted}}>{t('历史加载中…')}</Typography>}
                        </>
                    ) : (
                        <>
                            {renderLive()}
                            {loadingHistory && <Typography style={{fontSize: 10, lineHeight: 14, color: colors.textMuted}}>{t('历史加载中…')}</Typography>}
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
    const {t, colors} = usePanel();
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
                backgroundColor: colors.elevated,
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
                        // 选中态滑块
                        backgroundColor: colors.card,
                        transform: [{translateX: Animated.multiply(slide, tabWidth)}],
                        shadowColor: '#000',
                        shadowOpacity: 0.06,
                        shadowRadius: 3,
                        shadowOffset: {width: 0, height: 1},
                    }}
                />
            )}
            {TABS.map(tabItem => {
                const active = tab === tabItem.key;
                return (
                    <Pressable
                        key={tabItem.key}
                        onPress={() => onChange(tabItem.key)}
                        style={{flex: 1, alignItems: 'center', justifyContent: 'center', zIndex: 1}}
                    >
                        <Typography
                            className={active ? 'font-semibold' : undefined}
                            style={{fontSize: 13, lineHeight: 18, color: active ? colors.primary : colors.textMuted}}
                        >
                            {t(tabItem.label)}
                        </Typography>
                    </Pressable>
                );
            })}
        </View>
    );
}

// ===================== 基础标签（静态信息） =====================
function BasicTab({staticInfo, twoColumn}: {staticInfo?: IStaticInfo; twoColumn: boolean}) {
    const {t, colors} = usePanel();
    if (!staticInfo) {
        return <View className="py-8 items-center"><Typography className="text-sm" style={{color: colors.textMuted}}>{t('暂无静态信息')}</Typography></View>;
    }
    const {os, hardware, network, gpus} = staticInfo;
    const netIfaces = (network ?? []).filter(n => !n.internal);

    return (
        <View style={{flexDirection: 'row', flexWrap: 'wrap', rowGap: 12, justifyContent: 'space-between'}}>
            <InfoCard icon={<Monitor size={18} color="#3b82f6" />} color="#3b82f6" title={t('操作系统')} subtitle={`${os.distro} ${os.release}`} items={[
                {k: t('主机名'), v: txt(os.hostname)},
                {k: t('平台'), v: txt(os.platform)},
                {k: t('架构'), v: txt(os.arch)},
                {k: t('内核'), v: txt(os.kernel)},
                {k: t('系统代号'), v: txt(os.codename)},
                {k: t('构建版本'), v: txt(os.build)},
                {k: 'UEFI', v: yesNo(os.uefi, t)},
                {k: t('虚拟化'), v: yesNo(os.hypervizor, t)},
                {k: t('远程会话'), v: yesNo(os.remoteSession, t)},
            ]} twoColumn={twoColumn} />
            <InfoCard icon={<CircuitBoard size={18} color="#22c55e" />} color="#22c55e" title={t('主板')} subtitle={hardware.baseboard?.model || '-'} items={[
                {k: t('厂商'), v: txt(hardware.baseboard?.manufacturer)},
                {k: t('型号'), v: txt(hardware.baseboard?.model)},
                {k: t('版本'), v: txt(hardware.baseboard?.version)},
                {k: t('序列号'), v: txt(hardware.baseboard?.serial)},
                {k: t('资产标签'), v: txt(hardware.baseboard?.assetTag)},
            ]} twoColumn={twoColumn} />
            <InfoCard icon={<Microchip size={18} color="#f59e0b" />} color="#f59e0b" title="BIOS" subtitle={hardware.bios?.vendor || '-'} items={[
                {k: t('厂商'), v: txt(hardware.bios?.vendor)},
                {k: t('版本'), v: txt(hardware.bios?.version)},
                {k: t('发布日期'), v: txt(hardware.bios?.releaseDate)},
                {k: t('修订'), v: txt(hardware.bios?.revision)},
            ]} twoColumn={twoColumn} />
            <InfoCard icon={<Server size={18} color="#6366f1" />} color="#6366f1" title={t('机型')} subtitle={hardware.system?.manufacturer || '-'} items={[
                {k: t('型号'), v: txt(hardware.system?.model)},
                {k: t('版本'), v: txt(hardware.system?.version)},
                {k: t('序列号'), v: txt(hardware.system?.serial)},
                {k: 'SKU', v: txt(hardware.system?.sku)},
                {k: 'UUID', v: txt(hardware.system?.uuid)},
                {k: t('虚拟化'), v: yesNo(hardware.system?.virtual, t)},
            ]} twoColumn={twoColumn} />
            {netIfaces.length > 0 && (
                <InfoCard icon={<Network size={18} color="#0ea5e9" />} color="#0ea5e9" title={t('网络接口')} subtitle={t('{count} 个接口', {count: netIfaces.length})} items={netIfaces.flatMap((n, i) => ([
                    {k: t('接口 {index}', {index: i + 1}), v: t('{iface}{defaultSuffix}{virtualSuffix}', {
                        iface: txt(n.iface),
                        defaultSuffix: n.default ? t(' (默认)') : '',
                        virtualSuffix: n.virtual ? t(' · 虚拟') : '',
                    })},
                    {k: `IPv4 ${i + 1}`, v: txt(n.ip4)},
                    {k: `MAC ${i + 1}`, v: txt(n.mac)},
                    {k: t('速率 {index}', {index: i + 1}), v: n.speed ? formatLinkSpeed(n.speed) : '-'},
                    {k: `MTU ${i + 1}`, v: txt(n.mtu)},
                ]))} twoColumn={twoColumn} />
            )}
            {gpus && gpus.length > 0 && (
                <InfoCard icon={<Monitor size={18} color="#f97316" />} color="#f97316" title={t('显卡')} subtitle={t('{count} 个', {count: gpus.length})} items={gpus.flatMap((g, i) => ([
                    {k: t('显卡 {index}', {index: i + 1}), v: `${txt(g.vendor)} ${txt(g.model)}`},
                    {k: t('显存 {index}', {index: i + 1}), v: g.vram ? formatMegabytes(g.vram) : '-'},
                    {k: t('驱动 {index}', {index: i + 1}), v: txt(g.driverVersion)},
                ]))} twoColumn={twoColumn} />
            )}
        </View>
    );
}

/** 根据 label 语义返回对应的小图标（颜色加深，保证可读性） */
function labelIcon(label: string, color: string) {
    const l = label.toLowerCase();
    const c = color;
    const S = 13;
    if (l.includes('架构') || l.includes('arch') || l.includes('uefi')) return <CircuitBoard size={S} color={c} />;
    if (l.includes('内核') || l.includes('kernel')) return <Terminal size={S} color={c} />;
    if (l.includes('主机') || l.includes('hostname')) return <Server size={S} color={c} />;
    if (l.includes('厂商') || l.includes('manufacturer')) return <Factory size={S} color={c} />;
    if (l.includes('序列号') || l.includes('uuid') || l.includes('sku') || l.includes('mac') || l.includes('代号') || l.includes('serial') || l.includes('codename')) return <Tag size={S} color={c} />;
    if (l.includes('版本') || l.includes('version') || l.includes('revision') || l.includes('驱动') || l.includes('driver')) return <FileText size={S} color={c} />;
    if (l.includes('日期') || l.includes('date')) return <Calendar size={S} color={c} />;
    if (l.includes('频率') || l.includes('速率') || l.includes('调速') || l.includes('frequency') || l.includes('speed') || l.includes('governor')) return <Gauge size={S} color={c} />;
    if (l.includes('温度') || l.includes('temperature')) return <Thermometer size={S} color={c} />;
    if (l.includes('处理器') || l.includes('核') || l.includes('processor') || l.includes('core')) return <Cpu size={S} color={c} />;
    if (l.includes('内存') || l.includes('缓存') || l.includes('显存') || l.includes('插槽') || l.includes('memory') || l.includes('cache') || l.includes('vram') || l.includes('slot')) return <MemoryStick size={S} color={c} />;
    if (l.includes('磁盘') || l.includes('swap') || l.includes('容量') || l.includes('disk') || l.includes('capacity')) return <HardDrive size={S} color={c} />;
    if (l.includes('型号') || l.includes('规格') || l.includes('model') || l.includes('form factor')) return <Box size={S} color={c} />;
    if (l.includes('虚拟化') || l.includes('平台') || l.includes('virtualization') || l.includes('platform')) return <Monitor size={S} color={c} />;
    if (l.includes('使用率') || l.includes('状态') || l.includes('usage') || l.includes('status')) return <Activity size={S} color={c} />;
    if (l.includes('连接') || l.includes('网络') || l.includes('接口') || l.includes('ipv4') || l.includes('远程') || l.includes('connection') || l.includes('network') || l.includes('interface') || l.includes('remote')) return <Network size={S} color={c} />;
    if (l.includes('端点') || l.includes('endpoint')) return <Link size={S} color={c} />;
    if (l.includes('容器') || l.includes('container')) return <Container size={S} color={c} />;
    if (l.includes('运行中') || l.includes('running')) return <Play size={S} color={c} />;
    if (l.includes('暂停') || l.includes('paused')) return <Pause size={S} color={c} />;
    if (l.includes('停止') || l.includes('stopped')) return <Square size={S} color={c} />;
    if (l.includes('镜像') || l.includes('image')) return <Layers size={S} color={c} />;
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
    const {colors} = usePanel();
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
            <Card className="gap-2 p-4" style={{borderRadius: 12, backgroundColor: colors.card}}>
                <View className="flex flex-row items-center gap-2.5">
                    <View style={{width: 34, height: 34, borderRadius: 9, backgroundColor: color + '18', alignItems: 'center', justifyContent: 'center'}}>
                        {icon}
                    </View>
                    <View className="flex-1">
                        <Typography className="text-[13px] font-semibold" style={{color: colors.text}}>{title}</Typography>
                        <Typography style={{fontSize: 11, lineHeight: 15, color: colors.textMuted}} numberOfLines={1}>{subtitle}</Typography>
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
                                                    {labelIcon(it.k, colors.textMuted)}
                                                    <Typography style={{fontSize: 13, lineHeight: 15, color: colors.textMuted}} numberOfLines={1}>
                                                        {it.k}
                                                    </Typography>
                                                </View>
                                                <View style={{flex: 1, minWidth: 0, marginLeft: 8}}>
                                                    <Typography
                                                        className="font-semibold text-right"
                                                        style={{fontSize: 12, lineHeight: 16, letterSpacing: 0.2, color: colors.textSecondary}}
                                                        numberOfLines={1}
                                                    >
                                                        {it.v}
                                                    </Typography>
                                                </View>
                                            </View>
                                        ) : (
                                            <View style={{height: '100%', justifyContent: 'center'}}>
                                                <View className="flex flex-row items-center gap-1.5">
                                                    {labelIcon(it.k, colors.textMuted)}
                                                    <Typography style={{fontSize: 13, lineHeight: 15, color: colors.textMuted}} numberOfLines={1}>
                                                        {it.k}
                                                    </Typography>
                                                </View>
                                                <Typography
                                                    className="font-semibold"
                                                    style={{fontSize: 12, lineHeight: 16, letterSpacing: 0.2, marginTop: 0, color: colors.textSecondary}}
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
                            style={{position: 'absolute', right: 0, top: 0, width: 4, height: viewH, borderRadius: 2, backgroundColor: colors.border}}
                        >
                            <View style={{position: 'absolute', top: thumbY, width: 4, height: thumbH, borderRadius: 2, backgroundColor: colors.borderStrong}} />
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

/** 单位阶梯：factor 为相对基准单位的换算倍数，按升序排列 */
interface UnitStep {
    unit: string;
    factor: number;
}

/** 内存容量阶梯（基准 MB）：超过 1G 时升到 GB */
const MEM_UNIT_STEPS: UnitStep[] = [
    {unit: 'MB', factor: 1},
    {unit: 'GB', factor: 1024},
];
/** 网络速率阶梯（基准 KB/s）：超过 1M/s、1G/s 时逐级升档 */
const NET_UNIT_STEPS: UnitStep[] = [
    {unit: 'KB/s', factor: 1},
    {unit: 'MB/s', factor: 1024},
    {unit: 'GB/s', factor: 1024 * 1024},
];

/**
 * 按系列最大值挑选单位并整体缩放数值。
 * 图表的 fmtVal 对 >=10000 的值会加 k 前缀（16384 MB -> "16.4kMB"），
 * 所以必须在数据侧升档，保证读数始终落在可读区间。
 * 同一张图内所有系列共用同一单位，避免图例单位不一致。
 */
function scaleSeries(series: ChartSeries[], steps: UnitStep[]): {series: ChartSeries[]; unit: string} {
    let max = 0;
    for (const s of series) {
        for (const p of s.points) {
            if (Number.isFinite(p.value)) max = Math.max(max, Math.abs(p.value));
        }
    }
    let pick = steps[0];
    for (const st of steps) {
        if (max >= st.factor) pick = st;
    }
    if (pick.factor === 1) return {series, unit: pick.unit};
    return {
        series: series.map(s => ({
            ...s,
            points: s.points.map(p => ({ts: p.ts, value: Number.isFinite(p.value) ? p.value / pick.factor : p.value})),
        })),
        unit: pick.unit,
    };
}

/** 仅复制用于展示的系列名，保留历史数据中的中文内部标识与匹配逻辑 */
function MonitorLineChart({series, ...props}: React.ComponentProps<typeof LineChart>) {
    const {t, lang} = usePanel();
    const displaySeries = series.map(s => ({...s, name: translateSeriesName(lang, s.name, t)}));
    return <LineChart {...props} series={displaySeries} />;
}

// ===================== 核心标签（CPU + 内存） =====================
function CoreTab({cpu, mem, staticInfo, cpuHistory, memHistory, twoColumn}: {
    cpu?: ICpuUsageInfo; mem?: IMemUsageInfo; staticInfo?: IStaticInfo;
    cpuHistory: IHistoryResult | null; memHistory: IHistoryResult | null; twoColumn: boolean;
}) {
    const {t, colors} = usePanel();
    const [coreView, setCoreView] = useState<'line' | 'grid'>('line');
    const coreSeries = toChartSeries(cpuHistory, n => n.startsWith('核心'));
    // 容量类曲线按最大值自适应单位：超过 1G 时整体换成 GB，避免出现 "16.4kMB"
    const memOccupy = scaleSeries(toChartSeries(memHistory, n => MEM_OCCUPY_NAMES.includes(n)), MEM_UNIT_STEPS);
    const swapUsed = scaleSeries(toChartSeries(memHistory, n => n === SeriesName.mem.swapUsed), MEM_UNIT_STEPS);
    return (
        <View className="gap-3">
            {/* 静态信息在上（CPU / 内存尽量展示更多细节） */}
            <View style={{flexDirection: 'row', flexWrap: 'wrap', rowGap: 12, justifyContent: 'space-between'}}>
                <InfoCard icon={<Cpu size={18} color="#8b5cf6" />} color="#8b5cf6" title="CPU" subtitle={staticInfo?.cpu?.brand || '-'} items={[
                    {k: t('厂商'), v: txt(staticInfo?.cpu?.manufacturer)},
                    {k: t('型号'), v: txt(staticInfo?.cpu?.model)},
                    {k: t('物理核 / 逻辑核'), v: staticInfo?.cpu ? `${staticInfo.cpu.physicalCores} / ${staticInfo.cpu.cores}` : '-'},
                    {k: t('能效核 / 性能核'), v: staticInfo?.cpu ? `${staticInfo.cpu.efficiencyCores ?? '-'} / ${staticInfo.cpu.performanceCores ?? '-'}` : '-'},
                    {k: t('处理器数量'), v: txt(staticInfo?.cpu?.processors)},
                    {k: t('插槽'), v: txt(staticInfo?.cpu?.socket)},
                    {k: t('频率范围'), v: staticInfo?.cpu ? `${staticInfo.cpu.speedMin} - ${staticInfo.cpu.speedMax} GHz` : '-'},
                    {k: t('当前频率'), v: cpu ? `${cpu.currentSpeed} GHz` : '-'},
                    {k: t('温度'), v: cpu && cpu.temperature != null ? `${cpu.temperature}℃` : '-'},
                    {k: t('电压'), v: txt(staticInfo?.cpu?.voltage)},
                    {
                        k: t('一级缓存'),
                        v: staticInfo?.cpu?.cache ? formatBytes((staticInfo.cpu.cache.l1d || 0) + (staticInfo.cpu.cache.l1i || 0)) : '-',
                    },
                    {k: t('二级缓存'), v: staticInfo?.cpu?.cache?.l2 ? formatBytes(staticInfo.cpu.cache.l2) : '-'},
                    {k: t('三级缓存'), v: staticInfo?.cpu?.cache?.l3 ? formatBytes(staticInfo.cpu.cache.l3) : '-'},
                    {k: t('虚拟化'), v: yesNo(staticInfo?.cpu?.virtualization, t)},
                    {k: t('调速器'), v: txt(staticInfo?.cpu?.governor)},
                    {k: t('系列'), v: txt(staticInfo?.cpu?.family)},
                    {k: t('步进'), v: txt(staticInfo?.cpu?.stepping)},
                    {k: t('修订'), v: txt(staticInfo?.cpu?.revision)},
                ]} twoColumn={twoColumn} visibleRows={4} />
                <InfoCard
                    icon={<MemoryStick size={18} color="#06b6d4" />}
                    color="#06b6d4"
                    title={t('内存')}
                    subtitle={t('{count} 条 · 共 {size}', {
                        count: staticInfo?.mem?.length ?? 0,
                        size: formatBytes((staticInfo?.mem ?? []).reduce((a, m) => a + (m.size || 0), 0)),
                    })}
                    items={[
                        {k: t('使用率'), v: mem ? `${mem.usagePercent.toFixed(1)}%` : '-'},
                        {k: t('已用 / 总量'), v: mem ? `${formatBytes(mem.used)} / ${formatBytes(mem.total)}` : '-'},
                        {k: t('空闲'), v: mem ? formatBytes(mem.free) : '-'},
                        {k: t('可用'), v: mem ? formatBytes(mem.available) : '-'},
                        {k: t('活跃'), v: mem ? formatBytes(mem.active) : '-'},
                        {k: t('缓存'), v: mem ? formatBytes(mem.buffcache) : '-'},
                        {k: t('可回收'), v: mem ? formatBytes(mem.reclaimable) : '-'},
                        {k: t('Swap 使用'), v: mem ? `${formatBytes(mem.swapUsed)} / ${formatBytes(mem.swapTotal)}` : '-'},
                        {k: t('Swap 使用率'), v: mem ? `${mem.swapUsagePercent.toFixed(1)}%` : '-'},
                        ...(staticInfo?.mem ?? []).flatMap((m, i) => ([
                            {k: t('插槽 {index}', {index: i + 1}), v: `${txt(m.bank)} · ${txt(m.type)}`},
                            {k: t('容量 {index}', {index: i + 1}), v: `${formatBytes(m.size)}${m.clockSpeed ? ' · ' + m.clockSpeed + 'MHz' : ''}`},
                            {k: t('规格 {index}', {index: i + 1}), v: t('{formFactor}{eccSuffix}', {
                                formFactor: txt(m.formFactor),
                                eccSuffix: m.ecc != null ? ` · ECC ${m.ecc ? t('是') : t('否')}` : '',
                            })},
                            {k: t('厂商 {index}', {index: i + 1}), v: txt(m.manufacturer)},
                            {k: t('型号 {index}', {index: i + 1}), v: txt(m.partNum)},
                            {k: t('序列号 {index}', {index: i + 1}), v: txt(m.serialNum)},
                            {k: t('电压 {index}', {index: i + 1}), v: m.voltageConfigured != null ? `${m.voltageConfigured} V` : '-'},
                        ])),
                    ]}
                    twoColumn={twoColumn}
                    visibleRows={4}
                />
            </View>

            {/* 历史曲线在下（数据来自 queryHistory 回填 + 实时拼接） */}
            <View style={{flexDirection: 'row', flexWrap: 'wrap', rowGap: 12, justifyContent: 'space-between'}}>
                <ChartCard title={t('CPU 总使用率')} unit="%" twoColumn={twoColumn} icon={<Cpu size={15} color="#8b5cf6" />}>
                    <MonitorLineChart series={toChartSeries(cpuHistory, n => n === SeriesName.cpu.load)} height={190} unit="%" />
                </ChartCard>
                <ChartCard title={t('系统负载')} twoColumn={twoColumn} icon={<Gauge size={15} color="#8b5cf6" />}>
                    <MonitorLineChart series={toChartSeries(cpuHistory, n => LOAD_AVG_NAMES.includes(n))} height={190} />
                </ChartCard>
                <ChartCard title={t('CPU 负载分解')} unit="%" twoColumn={twoColumn} icon={<Activity size={15} color="#8b5cf6" />}>
                    <MonitorLineChart series={toChartSeries(cpuHistory, n => CPU_BREAKDOWN_NAMES.includes(n))} height={190} unit="%" />
                </ChartCard>
                <ChartCard
                    title={t('CPU 每核心使用率')}
                    unit="%"
                    twoColumn={twoColumn}
                    icon={<Microchip size={15} color="#8b5cf6" />}
                    extra={<ViewToggle
                        value={coreView}
                        onChange={setCoreView}
                        options={[{value: 'line', label: t('曲线')}, {value: 'grid', label: t('宫格')}]}
                    />}
                >
                    <View style={{height: CORE_CARD_CONTENT_H}}>
                        {coreView === 'line'
                            ? <MonitorLineChart series={coreSeries} height={190} unit="%" />
                            : <CoreGrid series={coreSeries} height={CORE_CARD_CONTENT_H} />}
                    </View>
                </ChartCard>
                <ChartCard title={t('内存使用率')} unit="%" twoColumn={twoColumn} icon={<MemoryStick size={15} color="#06b6d4" />}>
                    <MonitorLineChart series={toChartSeries(memHistory, n => n === SeriesName.mem.usagePercent)} height={190} unit="%" />
                </ChartCard>
                <ChartCard title={t('内存占用')} unit={memOccupy.unit} twoColumn={twoColumn} icon={<Layers size={15} color="#06b6d4" />}>
                    <MonitorLineChart series={memOccupy.series} height={190} unit={memOccupy.unit} />
                </ChartCard>
                <ChartCard title={t('Swap 使用')} unit={swapUsed.unit} twoColumn={twoColumn} icon={<HardDrive size={15} color={colors.textMuted} />}>
                    <MonitorLineChart series={swapUsed.series} height={190} unit={swapUsed.unit} />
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
    const {colors} = usePanel();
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
                backgroundColor: colors.elevated, flexDirection: 'row', position: 'relative',
            }}
        >
            {segWidth > 0 && (
                <Animated.View
                    style={{
                        position: 'absolute', top: 2, bottom: 2, left: 2, width: segWidth,
                        borderRadius: 4, backgroundColor: colors.card,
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
                            color: active ? colors.primary : colors.textMuted,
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
    const {t, colors} = usePanel();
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
                <Text className="text-xs" style={{color: colors.textMuted}}>{t('暂无数据')}</Text>
            </View>
        );
    }

    const tileWidth = windowWidth < 900 ? 112 : 132;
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
        <View style={{width: '100%', height}}>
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
                        style={{height: 4, borderRadius: 2, backgroundColor: colors.border, position: 'relative', overflow: 'hidden'}}
                    >
                        <View
                            style={{
                                position: 'absolute', left: thumbLeft, top: 0,
                                width: thumbWidth, height: 4, borderRadius: 2, backgroundColor: colors.borderStrong,
                            }}
                        />
                    </View>
                </View>
            )}
        </View>
    );
}

function CoreTile({series, width}: {series: ChartSeries; width: number}) {
    const {t, lang, colors} = usePanel();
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
                borderRadius: 8, borderWidth: 1, borderColor: colors.border,
                backgroundColor: colors.cardAlt, justifyContent: 'space-between',
            }}
        >
            <View style={{flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'}}>
                <Text style={{fontSize: 10, lineHeight: 14, color: colors.textMuted}}>{translateSeriesName(lang, series.name, t)}</Text>
                <Text style={{fontSize: 11, lineHeight: 14, fontWeight: '600', color: colors.text}}>
                    {current.toFixed(1)}%
                </Text>
            </View>
            <View style={{height: chartHeight}}>
                <Svg width="100%" height={chartHeight} viewBox={`0 0 ${chartWidth} ${chartHeight}`} preserveAspectRatio="none">
                    <SvgLine x1={0} y1={chartHeight / 2} x2={chartWidth} y2={chartHeight / 2} stroke={colors.chartGrid} strokeWidth={1} strokeDasharray="2 2" />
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
function smartHealth(d: DiskLayoutItem, t: Translate, colors: AppPalette): {label: string; color: string} {
    const passed = d.smartData?.smart_status?.passed;
    if (passed === true) return {label: t('正常'), color: colors.success};
    if (passed === false) return {label: t('异常'), color: colors.danger};
    const s = (d.smartStatus || '').toLowerCase();
    if (s === 'ok' || s === 'passed') return {label: t('正常'), color: colors.success};
    if (s.includes('fail')) return {label: t('异常'), color: colors.danger};
    return {label: d.smartStatus ? t(d.smartStatus) : t('未知'), color: colors.textMuted};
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
function CellText({text, dim, className, textStyle}: {
    text: string;
    dim: {flex?: number; width?: number};
    className?: string;
    textStyle?: any;
}) {
    const {colors} = usePanel();
    const [open, setOpen] = useState(false);
    const baseStyle = {minWidth: 0, paddingRight: 6, ...(dim.flex != null ? {flex: dim.flex} : {width: dim.width})} as any;
    const content = (
        <Typography className={className} style={[{fontSize: 12, lineHeight: 16, color: colors.textSecondary}, textStyle]} numberOfLines={1}>{text}</Typography>
    );
    const [hover, setHover] = useState(false);
    const [anchor, setAnchor] = useState<AnchorRect | null>(null);
    const cellRef = useRef<View>(null);

    /** 读取单元格在视口中的位置；浮窗用 fixed 定位挂到 body，不受列宽与祖先裁剪影响 */
    const measure = useCallback((el?: HTMLElement | null) => {
        const node = el ?? (cellRef.current as unknown as HTMLElement | null);
        if (!node?.getBoundingClientRect) return;
        const r = node.getBoundingClientRect();
        setAnchor({left: r.left, top: r.top, right: r.right, bottom: r.bottom});
    }, []);

    // 悬停期间页面滚动 / 窗口缩放时同步浮窗位置，避免浮窗留在原地
    useEffect(() => {
        if (!hover || Platform.OS !== 'web' || typeof window === 'undefined') return;
        const onChange = () => measure();
        window.addEventListener('scroll', onChange, true);
        window.addEventListener('resize', onChange);
        return () => {
            window.removeEventListener('scroll', onChange, true);
            window.removeEventListener('resize', onChange);
        };
    }, [hover, measure]);

    if (Platform.OS === 'web') {
        return (
            <View
                ref={cellRef}
                style={baseStyle}
                {...({
                    // 优先用事件目标测量（比 ref 更可靠），ref 作为滚动时的回退
                    onMouseEnter: (e: any) => {
                        measure(e?.currentTarget as HTMLElement | null);
                        setHover(true);
                    },
                    onMouseLeave: () => setHover(false),
                } as any)}
            >
                {content}
                {hover && anchor && <CellTooltip text={text} anchor={anchor} colors={colors} />}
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
    const {t, colors} = usePanel();
    return (
        <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
            <View style={{flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.backdrop, padding: 24}}>
                <View style={{width: '100%', maxWidth: 420, backgroundColor: colors.card, borderRadius: 12, padding: 16, gap: 10}}>
                    <Typography className="font-semibold" style={{fontSize: 14, lineHeight: 20, color: colors.text}}>{t('完整内容')}</Typography>
                    <Typography style={{fontSize: 13, lineHeight: 20, color: colors.textSecondary}}>{text}</Typography>
                    <Pressable
                        onPress={onClose}
                        style={{alignSelf: 'flex-end', paddingHorizontal: 14, paddingVertical: 7, borderRadius: 7, backgroundColor: colors.primarySoftAlt}}
                    >
                        <Typography style={{fontSize: 12, lineHeight: 16, color: colors.primary}}>{t('关闭')}</Typography>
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
    const {width} = useWindowDimensions();
    const {t, colors} = usePanel();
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

    const baseName = (p?: string) => deviceBaseName(p);

    /** 该物理磁盘自己的挂载点（实时 fsSize 的来源设备 + 静态块设备两路匹配） */
    const mountsOf = (d: DiskLayoutItem): string[] =>
        ownMountsOf(d, disk?.fsSize, staticInfo?.disk?.block);

    /** 容量使用率曲线：只画这块盘自己的分区；关联不到就留空，绝不回退到全部挂载点 */
    const capacitySeriesOf = (d: DiskLayoutItem) => {
        const mounts = mountsOf(d);
        if (mounts.length === 0) return [];
        return toChartSeries(diskHistory, n => mounts.some(m => n === SeriesName.disk.fs(m)));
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
    const smartColumns = SMART_COLUMNS.map(c => ({...c, label: t(c.label)}));

    return (
        <View className="gap-3">
            {/* 1. 每个硬盘两张实时卡片：左侧容量曲线卡，右侧 IO 曲线卡 */}
            {layout.map((d, i) => {
                const r = rateOf(d);
                const ownMounts = mountsOf(d);
                const capacitySeries = capacitySeriesOf(d);
                // 卡片排列与宽度由展示模式决定；曲线高度只按屏幕宽度自适应
                const chartH = compactScreen ? 130 : 150;
                const cardW = twoColumn ? '49.5%' : '100%';
                return (
                    <View key={`${d.device}-${i}`} style={{flexDirection: twoColumn ? 'row' : 'column', gap: 12, justifyContent: 'space-between'}}>
                        {/* 容量使用率卡片：只统计这块盘自己的分区 */}
                        <Card className="gap-2 p-4" style={{borderRadius: 12, backgroundColor: colors.card, width: cardW}}>
                            <View className="flex flex-row items-center gap-2 flex-wrap">
                                <HardDrive size={15} color="#0ea5e9" />
                                <Typography className="font-semibold" style={{fontSize: 14, lineHeight: 20, color: colors.textSecondary}} numberOfLines={1}>
                                    {txt(d.name || d.device)}
                                </Typography>
                                <Typography style={{fontSize: 11, lineHeight: 16, color: colors.textMuted}}>
                                    {formatBytes(d.size)} · {txt(d.type)}
                                </Typography>
                            </View>
                            <Typography style={{fontSize: 11, lineHeight: 16, color: colors.textMuted}} numberOfLines={2}>
                                {ownMounts.length > 0
                                    ? `${t('容量使用率')} · ${ownMounts.join(' / ')}`
                                    : t('容量使用率')}
                            </Typography>
                            {capacitySeries.length > 0 ? (
                                <MonitorLineChart series={capacitySeries} height={chartH} unit="%" />
                            ) : (
                                <View style={{height: chartH, alignItems: 'center', justifyContent: 'center'}}>
                                    <Typography style={{fontSize: 11, lineHeight: 16, color: colors.textMuted}}>
                                        {t('未关联到已挂载分区')}
                                    </Typography>
                                </View>
                            )}
                        </Card>

                        {/* 读写 IO 卡片 */}
                        <Card className="gap-2 p-4" style={{borderRadius: 12, backgroundColor: colors.card, width: cardW}}>
                            <View className="flex flex-row items-center gap-2 flex-wrap">
                                <HardDrive size={15} color="#f59e0b" />
                                <Typography className="font-semibold" style={{fontSize: 14, lineHeight: 20, color: colors.textSecondary}} numberOfLines={1}>
                                    {txt(d.name || d.device)} IO
                                </Typography>
                                {!r.own && <Typography style={{fontSize: 10, lineHeight: 14, color: colors.textMuted}}>{t('系统汇总')}</Typography>}
                            </View>
                            <Typography style={{fontSize: 11, lineHeight: 16, color: colors.textMuted}}>{t('读写 IO 速率')}</Typography>
                            <MonitorLineChart series={ioSeriesOf(d)} height={chartH} unit="MB/s" />
                        </Card>
                    </View>
                );
            })}

            {/* 2. 硬盘挂载点及容量 */}
            {disk && disk.fsSize.length > 0 && (
                <Card className="gap-2 p-4" style={{borderRadius: 12, backgroundColor: colors.card}}>
                    <View className="flex flex-row items-center gap-2">
                        <HardDrive size={15} color="#0ea5e9" />
                        <Typography className="font-semibold" style={{fontSize: 14, lineHeight: 20, color: colors.text}}>{t('硬盘挂载点及容量')}</Typography>
                    </View>
                    <Separator variant="thin" />
                    {disk.fsSize.map(f => (
                        <View key={f.mount} className="gap-1 py-1">
                            <View className="flex flex-row justify-between">
                                <Typography style={{fontSize: 11, color: colors.textSecondary}}>{f.mount} ({f.type})</Typography>
                                <Typography style={{fontSize: 10, color: colors.textMuted}}>{f.use.toFixed(1)}% ({formatBytes(f.used)} / {formatBytes(f.size)})</Typography>
                            </View>
                            <ProgressBar percent={f.use} color={f.use > 90 ? colors.danger : f.use > 70 ? colors.warning : colors.primary} />
                        </View>
                    ))}
                </Card>
            )}
            {(!disk || disk.fsSize.length === 0) && (staticInfo?.disk?.block?.length ?? 0) > 0 && (
                <Card className="gap-2 p-4" style={{borderRadius: 12, backgroundColor: colors.card}}>
                    <View className="flex flex-row items-center gap-2">
                        <HardDrive size={15} color="#0ea5e9" />
                        <Typography className="font-semibold" style={{fontSize: 14, lineHeight: 20, color: colors.text}}>{t('硬盘挂载点及容量')}</Typography>
                    </View>
                    <Separator variant="thin" />
                    {staticInfo!.disk.block!.map((b, i) => (
                        <View key={b.name ?? b.identifier ?? i} className="flex flex-row items-center justify-between py-1">
                            <View className="flex flex-row items-center gap-1.5">
                                <HardDrive size={13} color={colors.textMuted} />
                                <Typography style={{fontSize: 10, color: colors.textMuted}}>{b.mount || b.name || b.identifier}</Typography>
                            </View>
                            <Typography className="font-medium" style={{fontSize: 11, color: colors.textSecondary}}>
                                {b.size ? formatBytes(b.size) : '-'}{b.fsType ? ` · ${b.fsType}` : ''}
                            </Typography>
                        </View>
                    ))}
                </Card>
            )}

            {/* 3. SMART 信息表格：点击行打开侧边详情 */}
            <Card className="gap-2 p-4" style={{borderRadius: 12, backgroundColor: colors.card, position: 'relative', overflow: 'visible'}}>
                <View className="flex flex-row items-center justify-between" style={{gap: 8, flexWrap: 'wrap'}}>
                    <View className="flex flex-row items-center gap-2" style={{flexShrink: 1}}>
                        <Activity size={15} color="#0ea5e9" />
                        <Typography className="font-semibold" style={{fontSize: 13, lineHeight: 18, color: colors.text}}>{t('硬盘 SMART 信息')}</Typography>
                        {!compactScreen && (
                            <Typography style={{fontSize: 11, lineHeight: 16, color: colors.textMuted}}>{t('点击行查看详情')}</Typography>
                        )}
                    </View>
                    <View className="flex flex-row items-center" style={{gap: 8}}>
                        <Typography style={{fontSize: 11, lineHeight: 16, color: colors.textMuted}}>
                            {staticInfo?.collectedAt ? t('更新于 {time}', {time: formatSmartTime(staticInfo.collectedAt)}) : t('SMART 尚未上报')}
                        </Typography>
                        <Pressable
                            onPress={onRefreshSmart}
                            disabled={refreshingSmart}
                            style={{
                                flexDirection: 'row', alignItems: 'center', gap: 4,
                                paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6,
                                backgroundColor: colors.primarySoftAlt, opacity: refreshingSmart ? 0.6 : 1,
                            }}
                        >
                            <RefreshCw size={11} color={colors.primary} />
                            <Typography style={{fontSize: 11, lineHeight: 16, color: colors.primary}}>
                                {refreshingSmart ? t('刷新中') : t('刷新')}
                            </Typography>
                        </Pressable>
                    </View>
                </View>
                {smartRefreshError && (
                    <Typography style={{fontSize: 11, lineHeight: 16, color: colors.danger}} numberOfLines={2}>
                        {t('SMART 刷新失败：{error}', {error: smartRefreshError})}
                    </Typography>
                )}
                <Separator variant="thin" />
                {layout.length === 0 ? (
                    <Typography className="py-2" style={{fontSize: 12, lineHeight: 16, color: colors.textMuted}}>{t('暂无硬盘信息')}</Typography>
                ) : (
                    <TableContainer scroll={compactScreen} minWidth={SMART_TABLE_W}>
                        <View style={{width: '100%'}}>
                            <View className="flex flex-row items-center" style={{height: 30, backgroundColor: colors.cardAlt, borderRadius: 6, paddingHorizontal: 8}}>
                                {smartColumns.map(c => (
                                    <View key={c.label} style={{...colDim(c), minWidth: 0}}>
                                        <Typography style={{fontSize: 12, lineHeight: 16, color: colors.textMuted}} numberOfLines={1}>{c.label}</Typography>
                                    </View>
                                ))}
                                <View style={{width: 16}} />
                            </View>
                        {layout.map((d, i) => {
                            const health = smartHealth(d, t, colors);
                            return (
                                <Pressable
                                    key={`${d.device}-${i}`}
                                    onPress={() => setDetail(d)}
                                    className="flex flex-row items-center"
                                    style={{height: 36, paddingHorizontal: 8, borderBottomWidth: 1, borderBottomColor: colors.divider}}
                                >
                                    <CellText text={txt(d.device)} dim={colDim(SMART_COLUMNS[0])} />
                                    <CellText text={txt(d.name || d.vendor)} dim={colDim(SMART_COLUMNS[1])} />
                                    <CellText text={txt(d.serialNum)} dim={colDim(SMART_COLUMNS[2])} />
                                    <CellText text={formatBytes(d.size)} dim={colDim(SMART_COLUMNS[3])} />
                                    <CellText text={txt(d.type)} dim={colDim(SMART_COLUMNS[4])} />
                                    <CellText text={txt(d.interfaceType)} dim={colDim(SMART_COLUMNS[5])} />
                                    <CellText
                                        text={health.label}
                                        dim={colDim(SMART_COLUMNS[6])}
                                        className="font-medium"
                                        textStyle={{color: health.color}}
                                    />
                                    <CellText text={d.temperature != null ? `${d.temperature}℃` : '-'} dim={colDim(SMART_COLUMNS[7])} />
                                    <CellText
                                        text={d.smartData?.power_on_time?.hours != null ? formatPowerOnHours(d.smartData.power_on_time.hours, t) : '-'}
                                        dim={colDim(SMART_COLUMNS[8])}
                                    />
                                    <CellText
                                        text={d.smartData?.power_cycle_count != null ? String(d.smartData.power_cycle_count) : '-'}
                                        dim={colDim(SMART_COLUMNS[9])}
                                    />
                                    <Pressable style={{width: 16, alignItems: 'flex-end'}} onPress={() => setDetail(d)}>
                                        <ChevronRight size={14} color={colors.textFaint} />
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
    const {width} = useWindowDimensions();
    const {t, colors} = usePanel();
    const compactScreen = width < 900;
    const colDim = (c: {flex: number; w: number}) => (compactScreen ? {width: c.w} : {flex: c.flex});
    const netColumns = NET_COLUMNS.map(c => ({...c, label: t(c.label)}));

    // 表格行：优先使用静态信息，缺失时回退实时接口名
    const rows: string[][] = ifaces.length > 0
        ? ifaces.map(n => ([
            txt(n.iface), txt(n.operstate), txt(n.ip4), txt(n.ip4subnet), txt(n.ip6), txt(n.mac),
            n.speed ? formatLinkSpeed(n.speed) : '-', txt(n.mtu), txt(n.duplex), txt(n.type),
            yesNo(n.default, t), yesNo(n.virtual, t), yesNo(n.dhcp, t), txt(n.dnsSuffix),
        ]))
        : live.map(n => ([
            txt(n.iface), txt(n.operstate), '-', '-', '-', '-', '-', '-', '-', '-', '-', '-', '-', '-',
        ]));

    return (
        <View className="gap-3">
            <Card className="gap-2 p-4" style={{borderRadius: 12, backgroundColor: colors.card, position: 'relative', overflow: 'visible'}}>
                <View className="flex flex-row items-center justify-between">
                    <View className="flex flex-row items-center gap-2">
                        <Network size={15} color="#0ea5e9" />
                        <Typography className="font-semibold" style={{fontSize: 13, lineHeight: 18, color: colors.text}}>{t('网络接口信息')}</Typography>
                    </View>
                    <Typography style={{fontSize: 11, lineHeight: 16, color: colors.textMuted}}>{t('{count} 个接口', {count: rows.length})}</Typography>
                </View>
                <Separator variant="thin" />
                {rows.length === 0 ? (
                    <Typography className="py-2" style={{fontSize: 12, lineHeight: 16, color: colors.textMuted}}>{t('暂无网络接口信息')}</Typography>
                ) : (
                    <TableContainer scroll={compactScreen} minWidth={NET_TABLE_W}>
                        <View style={{width: '100%'}}>
                            <View className="flex flex-row items-center" style={{height: 30, backgroundColor: colors.cardAlt, borderRadius: 6, paddingHorizontal: 8}}>
                                {netColumns.map(c => (
                                    <View key={c.label} style={{...colDim(c), minWidth: 0}}>
                                        <Typography style={{fontSize: 12, lineHeight: 16, color: colors.textMuted}} numberOfLines={1}>{c.label}</Typography>
                                    </View>
                                ))}
                            </View>
                            {rows.map((row, i) => (
                                <View
                                    key={`${row[0]}-${i}`}
                                    className="flex flex-row items-center"
                                    style={{height: 34, paddingHorizontal: 8, borderBottomWidth: 1, borderBottomColor: colors.divider}}
                                >
                                    {row.map((cell, j) => (
                                        <CellText
                                            key={j}
                                            text={cell}
                                            dim={colDim(NET_COLUMNS[j])}
                                            className={j === 0 ? 'font-medium' : undefined}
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
                    {live.map(n => {
                        // 速率曲线按最大值自适应单位：超过 1M/s、1G/s 时逐级升档
                        const throughput = scaleSeries(
                            toChartSeries(netHistory, name => name === SeriesName.net.rx(n.iface) || name === SeriesName.net.tx(n.iface)),
                            NET_UNIT_STEPS,
                        );
                        return (
                            <ChartCard
                                key={n.iface}
                                title={n.iface}
                                unit={throughput.unit}
                                twoColumn={twoColumn}
                                icon={<Network size={15} color="#0ea5e9" />}
                                extra={
                                    <View className="flex flex-row items-center" style={{gap: 10}}>
                                        <Typography style={{fontSize: 10, color: colors.textMuted}}>↓ {formatByteRate(n.rxSec)}</Typography>
                                        <Typography style={{fontSize: 10, color: colors.textMuted}}>↑ {formatByteRate(n.txSec)}</Typography>
                                    </View>
                                }
                            >
                                <MonitorLineChart
                                    series={throughput.series}
                                    height={170}
                                    unit={throughput.unit}
                                />
                            </ChartCard>
                        );
                    })}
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
    const {t, colors} = usePanel();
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
        diag.push({k: 'SMART 状态', v: sd.smart_status?.passed ? t('通过') : t('异常')});
        if (sd.temperature?.current != null) diag.push({k: '当前温度', v: `${sd.temperature.current}℃`});
        if (sd.power_on_time?.hours != null) diag.push({k: '通电时间', v: formatPowerOnHours(sd.power_on_time.hours, t)});
        if (sd.power_cycle_count != null) diag.push({k: '通电次数', v: String(sd.power_cycle_count)});
        if (sd.ata_smart_error_log?.summary) diag.push({k: '错误日志条数', v: String(sd.ata_smart_error_log.summary.count ?? 0)});
        if (selfTest) {
            diag.push({k: '自检次数', v: String(selfTest.count ?? 0)});
            diag.push({k: '自检错误数', v: t('{total}（过期 {outdated}）', {
                total: selfTest.error_count_total ?? 0,
                outdated: selfTest.error_count_outdated ?? 0,
            })});
        }
        if (nvme) {
            if (nvme.critical_warning != null) diag.push({k: '关键警告', v: String(nvme.critical_warning)});
            if (nvme.percentage_used != null) diag.push({k: '寿命消耗', v: `${nvme.percentage_used}%`});
            if (nvme.available_spare != null) diag.push({k: '可用备用空间', v: `${nvme.available_spare}%`});
            if (nvme.media_errors != null) diag.push({k: '介质错误', v: String(nvme.media_errors)});
            if (nvme.unsafe_shutdowns != null) diag.push({k: '异常断电', v: String(nvme.unsafe_shutdowns)});
            if (nvme.num_err_log_entries != null) diag.push({k: '错误日志条数', v: String(nvme.num_err_log_entries)});
            if (nvme.data_units_read != null) diag.push({k: '累计读取', v: t('{value} 单位', {value: nvme.data_units_read})});
            if (nvme.data_units_written != null) diag.push({k: '累计写入', v: t('{value} 单位', {value: nvme.data_units_written})});
        }
    }

    return (
        <Modal visible transparent animationType="fade" onRequestClose={onClose}>
            <View style={{flex: 1, alignItems: 'center', justifyContent: 'center'}}>
                <Pressable
                    onPress={onClose}
                    style={{position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: colors.backdrop}}
                />
                <View
                    style={Platform.OS === 'web' ? {
                        // Web：沿用右侧抽屉，占满高度
                        position: 'absolute', top: 0, right: 0, bottom: 0,
                        width: '100%', maxWidth: 560, backgroundColor: colors.card,
                        borderTopLeftRadius: 14, borderBottomLeftRadius: 14,
                        shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 18, shadowOffset: {width: -4, height: 0},
                    } : {
                        // App：改为居中弹出模态框，避免占满全高延伸到状态栏
                        // 注意：必须用确定高度（height），只给 maxHeight 时内部 flex:1 的 ScrollView 会被压成 0 高
                        width: '92%', maxWidth: 560, height: '85%',
                        backgroundColor: colors.card, borderRadius: 14, overflow: 'hidden',
                        shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 20, shadowOffset: {width: 0, height: 8},
                        elevation: 8,
                    }}
                >
                    <View
                        className="flex flex-row items-center justify-between px-5"
                        style={{height: 56, borderBottomWidth: 1, borderBottomColor: colors.divider}}
                    >
                        <View style={{flex: 1}}>
                            <Typography className="text-[14px] font-semibold" style={{color: colors.text}} numberOfLines={1}>
                                {txt(diskInfo.name || diskInfo.device)}
                            </Typography>
                            <Typography className="text-[10px]" style={{color: colors.textMuted}}>{t('SMART 详情')}</Typography>
                        </View>
                        <Pressable onPress={onClose} style={{padding: 6}}>
                            <X size={18} color={colors.textMuted} />
                        </Pressable>
                    </View>

                    <ScrollView
                        className="flex-1"
                        contentContainerStyle={{padding: 16, gap: 18}}
                        showsVerticalScrollIndicator={false}
                    >
                        <DrawerSection title={t('基本信息')}>
                            <KeyValueGrid items={basics} cols={2} />
                        </DrawerSection>

                        <DrawerSection title={t('诊断信息')}>
                            {sd ? <KeyValueGrid items={diag} cols={2} /> : (
                                <Typography style={{fontSize: 13, lineHeight: 18, color: colors.textMuted}}>
                                    {t('未采集到 SMART 原始数据（需在 agent 主机安装 smartmontools）')}
                                </Typography>
                            )}
                        </DrawerSection>

                        {attrs.length > 0 && (
                            <DrawerSection title={t('SMART 属性（{count}）', {count: attrs.length})}>
                                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{width: '100%'}}>
                                    <View style={{minWidth: 570}}>
                                        <View className="flex flex-row items-center" style={{height: 32, backgroundColor: colors.cardAlt, borderRadius: 6, paddingHorizontal: 8}}>
                                            {[['ID', 40], ['属性', 190], ['当前', 60], ['最差', 60], ['阈值', 60], ['原始值', 160]].map(([l, w]) => (
                                                <View key={String(l)} style={{width: Number(w)}}>
                                                    <Typography className="text-[11px]" style={{color: colors.textMuted}}>{t(String(l))}</Typography>
                                                </View>
                                            ))}
                                        </View>
                                        {attrs.map(a => (
                                            <View
                                                key={`${a.id}-${a.name}`}
                                                className="flex flex-row items-center"
                                                style={{height: 32, paddingHorizontal: 8, borderBottomWidth: 1, borderBottomColor: colors.divider}}
                                            >
                                                <View style={{width: 40}}><Typography style={{fontSize: 12, color: colors.textMuted}}>{a.id}</Typography></View>
                                                <View style={{width: 190, paddingRight: 8}}><Typography style={{fontSize: 12, color: colors.textSecondary}} numberOfLines={1}>{a.name}</Typography></View>
                                                <View style={{width: 60}}><Typography style={{fontSize: 12, color: colors.textSecondary}}>{a.value}</Typography></View>
                                                <View style={{width: 60}}><Typography style={{fontSize: 12, color: colors.textSecondary}}>{a.worst}</Typography></View>
                                                <View style={{width: 60}}><Typography style={{fontSize: 12, color: colors.textSecondary}}>{a.thresh}</Typography></View>
                                                <View style={{width: 160, paddingRight: 8}}><Typography style={{fontSize: 12, color: colors.textSecondary}} numberOfLines={1}>{a.raw?.string ?? a.raw?.value ?? '-'}</Typography></View>
                                            </View>
                                        ))}
                                    </View>
                                </ScrollView>
                            </DrawerSection>
                        )}

                        {selfTest && (selfTest.table?.length ?? 0) > 0 && (
                            <DrawerSection title={t('自检记录')}>
                                {selfTest.table.map((test, i) => (
                                    <View key={i} className="flex flex-row items-center justify-between" style={{height: 32, borderBottomWidth: 1, borderBottomColor: colors.divider}}>
                                        <Typography style={{fontSize: 12, color: colors.textSecondary}}>{test.type?.string ?? '-'}</Typography>
                                        <Typography style={{fontSize: 12, color: colors.textMuted}}>{test.status?.string ?? '-'}</Typography>
                                        <Typography style={{fontSize: 12, color: colors.textMuted}}>{test.lifetime_hours != null ? t('{hours} 小时', {hours: test.lifetime_hours}) : '-'}</Typography>
                                    </View>
                                ))}
                            </DrawerSection>
                        )}

                        <DrawerSection title={t('SMART 原始输出')}>
                            <ScrollView nestedScrollEnabled style={{maxHeight: 260, backgroundColor: colors.codeBackground, borderRadius: 8, padding: 10}}>
                                <Text style={{fontFamily: 'monospace', fontSize: 11, color: colors.codeText}}>
                                    {sd ? JSON.stringify(sd, null, 2) : t('未采集到 SMART 原始数据')}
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
    const {colors} = usePanel();
    return (
        <View style={{gap: 8}}>
            <Typography className="font-semibold" style={{fontSize: 14, lineHeight: 20, color: colors.textSecondary}}>{title}</Typography>
            {children}
        </View>
    );
}

function KeyValueGrid({items, cols}: {items: {k: string; v: string}[]; cols: number}) {
    const {t, colors} = usePanel();
    return (
        <View style={{flexDirection: 'row', flexWrap: 'wrap'}}>
            {items.map(it => {
                const Icon = SMART_FIELD_ICONS[it.k] ?? Info;
                return (
                    <View key={it.k} style={{width: `${100 / cols}%`, paddingVertical: 6, paddingRight: 8}}>
                        <View className="flex flex-row items-center" style={{gap: 4}}>
                            <Icon size={13} color={colors.textFaint} />
                            <Typography style={{fontSize: 12, lineHeight: 16, color: colors.textMuted}} numberOfLines={1}>{t(it.k)}</Typography>
                        </View>
                        <Typography className="font-medium" style={{fontSize: 14, lineHeight: 20, color: colors.text}} numberOfLines={2}>{it.v}</Typography>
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
function dockerStateColor(state: string, colors: AppPalette): string {
    const s = (state || '').toLowerCase();
    if (s === 'running' || s === '运行中') return colors.success;
    if (s === 'paused' || s === '已暂停') return colors.warning;
    if (s === 'restarting' || s === '重启中') return colors.primary;
    return colors.textMuted;
}

/** 容器操作二次确认文案 */
const CONTAINER_ACTION_CONFIRM = {
    start: {
        title: '启动容器',
        confirmText: '启动',
        message: '确定要启动容器「{name}」吗？',
    },
    stop: {
        title: '停止容器',
        confirmText: '停止',
        message: '确定要停止容器「{name}」吗？停止后该服务将不可用。',
    },
    restart: {
        title: '重启容器',
        confirmText: '重启',
        message: '确定要重启容器「{name}」吗？重启期间服务会短暂中断。',
    },
} as const;

function DockerTab({agentId, docker, containers, twoColumn}: {
    agentId: number;
    docker?: IDockerServiceInfo; containers?: IDockerContainerInfo[]; twoColumn: boolean;
}) {
    // hook 必须在条件返回之前调用
    const {width, height} = useWindowDimensions();
    const {t, colors} = usePanel();
    const compactScreen = width < 900;
    const colDim = (c: {flex: number; w: number}) => (compactScreen ? {width: c.w} : {flex: c.flex});
    const dockerColumns = DOCKER_COLUMNS.map(c => ({...c, label: t(c.label)}));

    /** 三点操作菜单、二次确认、inspect 详情 */
    const [menu, setMenu] = useState<{container: IDockerContainerInfo; rect: ActionMenuRect} | null>(null);
    const [confirmAction, setConfirmAction] = useState<{kind: 'start' | 'stop' | 'restart'; container: IDockerContainerInfo} | null>(null);
    const [inspectTarget, setInspectTarget] = useState<IDockerContainerInfo | null>(null);
    const [inspectText, setInspectText] = useState('');
    const [inspectError, setInspectError] = useState<string | null>(null);
    const [inspectLoading, setInspectLoading] = useState(false);

    /** 执行容器启停/重启 */
    const runContainerAction = async (kind: 'start' | 'stop' | 'restart', c: IDockerContainerInfo) => {
        const labels = {start: t('运行'), stop: t('停止'), restart: t('重启')} as const;
        try {
            const res = kind === 'start'
                ? await RestHub.startAgentContainer(agentId, c.id)
                : kind === 'stop'
                    ? await RestHub.stopAgentContainer(agentId, c.id)
                    : await RestHub.restartAgentContainer(agentId, c.id);
            if (res.isOk()) {
                MessageHub.emitNotifier('info', t('{action}指令已下发：{container}', {action: labels[kind], container: c.name}));
            } else {
                MessageHub.emitNotifier('error', res.msg ? t(res.msg) : t('{action}容器失败', {action: labels[kind]}));
            }
        } catch (e: any) {
            MessageHub.emitNotifier('error', e?.message ? t(e.message) : t('{action}容器失败', {action: labels[kind]}));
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
                setInspectError(res.msg ? t(res.msg) : t('读取容器详情失败'));
            }
        } catch (e: any) {
            setInspectError(e?.message ? t(e.message) : t('读取容器详情失败'));
        } finally {
            setInspectLoading(false);
        }
    };

    if (!docker) {
        return <View className="py-8 items-center"><Typography className="text-sm" style={{color: colors.textMuted}}>{t('Docker 监控未启用')}</Typography></View>;
    }
    return (
        <View className="gap-3">
            <View style={{flexDirection: 'row', flexWrap: 'wrap', rowGap: 12, justifyContent: 'space-between'}}>
                <InfoCard icon={<Container size={18} color="#8b5cf6" />} color="#8b5cf6" title={t('Docker 服务')}
                    subtitle={!docker.installed ? t('未安装') : docker.connected ? docker.stats.version : t('未连接')}
                    items={[
                        {k: t('连接方式'), v: t(docker.connectionType)},
                        {k: t('状态'), v: !docker.installed ? t('未安装') : docker.connected ? t('已连接') : t('未连接')},
                        {k: t('端点'), v: docker.endpoint},
                    ]} twoColumn={twoColumn} />
                <InfoCard icon={<Layers size={18} color="#22c55e" />} color="#22c55e" title={t('概览')} subtitle={t('{running}/{total} 运行中', {
                    running: docker.stats.containersRunning,
                    total: docker.stats.containers,
                })} items={[
                    {k: t('容器总数'), v: String(docker.stats.containers)},
                    {k: t('运行中'), v: String(docker.stats.containersRunning)},
                    {k: t('已暂停'), v: String(docker.stats.containersPaused)},
                    {k: t('已停止'), v: String(docker.stats.containersStopped)},
                    {k: t('镜像数'), v: String(docker.stats.images)},
                ]} twoColumn={twoColumn} />
            </View>

            {containers && containers.length > 0 && (
                <Card className="gap-2 p-4" style={{borderRadius: 12, backgroundColor: colors.card}}>
                    <View className="flex flex-row items-center gap-2">
                        <Container size={15} color="#8b5cf6" />
                        <Typography className="font-semibold" style={{fontSize: 14, lineHeight: 20, color: colors.text}}>{t('容器列表（{count}）', {count: containers.length})}</Typography>
                        {compactScreen && (
                            <Typography style={{fontSize: 10, lineHeight: 14, color: colors.textMuted}}>{t('左右滑动查看')}</Typography>
                        )}
                    </View>
                    <Separator variant="thin" />
                    <TableContainer scroll={compactScreen} minWidth={DOCKER_TABLE_W}>
                        <View style={{width: '100%'}}>
                            <View className="flex flex-row items-center" style={{height: 30, backgroundColor: colors.cardAlt, borderRadius: 6, paddingHorizontal: 8}}>
                                {dockerColumns.map((c, i) => (
                                    <View
                                        key={c.label}
                                        style={{...colDim(c), minWidth: 0, alignItems: i === DOCKER_COLUMNS.length - 1 ? 'flex-end' : 'flex-start'}}
                                    >
                                        <Typography style={{fontSize: 12, lineHeight: 16, color: colors.textMuted}} numberOfLines={1}>{c.label}</Typography>
                                    </View>
                                ))}
                            </View>
                            {containers.map((c, i) => {
                                const u = c.usage;
                                return (
                                    <View
                                        key={`${c.id}-${i}`}
                                        className="flex flex-row items-center"
                                        style={{height: 36, paddingHorizontal: 8, borderBottomWidth: 1, borderBottomColor: colors.divider}}
                                    >
                                        <CellText text={c.name} dim={colDim(DOCKER_COLUMNS[0])} className="font-medium" />
                                        <View style={{...colDim(DOCKER_COLUMNS[1]), minWidth: 0, paddingRight: 6}}>
                                            <Typography
                                                className="font-medium"
                                                style={{fontSize: 12, lineHeight: 16, color: dockerStateColor(c.state, colors)}}
                                                numberOfLines={1}
                                            >
                                                {c.state ? t(c.state) : '-'}
                                            </Typography>
                                        </View>
                                        <CellText text={c.image} dim={colDim(DOCKER_COLUMNS[2])} />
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
                    {
                        label: t('运行'), icon: <Play size={14} color={colors.success} />, color: colors.textSecondary,
                        disabled: menu.container.state === 'running',
                        onPress: () => setConfirmAction({kind: 'start', container: menu.container}),
                    },
                    {
                        label: t('停止'), icon: <Square size={14} color={colors.danger} />, color: colors.textSecondary,
                        disabled: menu.container.state !== 'running',
                        onPress: () => setConfirmAction({kind: 'stop', container: menu.container}),
                    },
                    {
                        label: t('重启'), icon: <RefreshCw size={14} color={colors.primary} />, color: colors.textSecondary,
                        disabled: menu.container.state !== 'running',
                        onPress: () => setConfirmAction({kind: 'restart', container: menu.container}),
                    },
                    {
                        label: t('查看详情'), icon: <FileText size={14} color={colors.textSecondary} />, color: colors.textSecondary,
                        dividerBefore: true,
                        onPress: () => void openInspect(menu.container),
                    },
                ] : []}
                windowWidth={width}
                windowHeight={height}
                onClose={() => setMenu(null)}
            />

            {/* 容器操作二次确认（统一样式） */}
            <ConfirmDialog
                state={confirmAction ? {
                    title: t(CONTAINER_ACTION_CONFIRM[confirmAction.kind].title),
                    message: t(CONTAINER_ACTION_CONFIRM[confirmAction.kind].message, {name: confirmAction.container.name}),
                    confirmText: t(CONTAINER_ACTION_CONFIRM[confirmAction.kind].confirmText),
                    danger: confirmAction.kind !== 'start',
                    onConfirm: () => runContainerAction(confirmAction.kind, confirmAction.container),
                } : null}
                onClose={() => setConfirmAction(null)}
            />

            {/* 容器 inspect 详情：代码风格 JSON */}
            <Modal visible={!!inspectTarget} transparent animationType="fade" statusBarTranslucent onRequestClose={() => setInspectTarget(null)}>
                <View style={{flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.backdrop, padding: 16}}>
                    <View style={{width: '100%', maxWidth: 820, height: '88%', backgroundColor: colors.card, borderRadius: 12, overflow: 'hidden'}}>
                        <View
                            className="flex flex-row items-center justify-between"
                            style={{height: 52, paddingHorizontal: 16, borderBottomWidth: 1, borderBottomColor: colors.divider}}
                        >
                            <View style={{flex: 1}}>
                                <Typography className="font-semibold" style={{fontSize: 14, lineHeight: 20, color: colors.text}} numberOfLines={1}>
                                    {inspectTarget?.name}
                                </Typography>
                                <Typography style={{fontSize: 10, lineHeight: 14, color: colors.textMuted}}>{t('容器 inspect 详情')}</Typography>
                            </View>
                            <Pressable onPress={() => setInspectTarget(null)} style={{padding: 6}}>
                                <X size={18} color={colors.textMuted} />
                            </Pressable>
                        </View>
                        <ScrollView style={{flex: 1}} contentContainerStyle={{padding: 12}}>
                            {inspectLoading ? (
                                <Typography style={{fontSize: 12, paddingVertical: 16, color: colors.textMuted}}>{t('加载中…')}</Typography>
                            ) : inspectError ? (
                                <Typography style={{fontSize: 12, lineHeight: 18, color: colors.danger}}>{inspectError}</Typography>
                            ) : (
                                <View style={{backgroundColor: colors.codeBackground, borderRadius: 8, padding: 12}}>
                                    <Text style={{fontFamily: 'monospace', fontSize: 11, lineHeight: 16, color: colors.codeText}}>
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
    const {colors} = usePanel();
    const [hovered, setHovered] = useState(false);
    return (
        <View
            style={{width: twoColumn ? '49.5%' : '100%', zIndex: hovered ? 20 : 1, overflow: 'visible'}}
            {...({onMouseEnter: () => setHovered(true), onMouseLeave: () => setHovered(false)} as any)}
        >
            <Card className="gap-1.5 p-4" style={{borderRadius: 12, backgroundColor: colors.card, overflow: 'visible'}}>
                <View className="flex-row items-center justify-between">
                    <View className="flex-row items-center" style={{gap: 8, flex: 1}}>
                        {icon}
                        <Typography className="font-semibold" style={{fontSize: 14, lineHeight: 20, color: colors.text}}>{title}</Typography>
                        {extra}
                    </View>
                    {unit ? <Typography style={{fontSize: 10, lineHeight: 14, color: colors.textMuted}}>{unit}</Typography> : null}
                </View>
                {children}
            </Card>
        </View>
    );
}

function ProgressBar({percent, color}: {percent: number; color: string}) {
    const {colors} = usePanel();
    return (
        <View className="w-full h-1.5 rounded-full overflow-hidden" style={{backgroundColor: colors.cardAlt}}>
            <View style={{width: `${Math.min(percent, 100)}%`, height: '100%', backgroundColor: color, borderRadius: 4}} />
        </View>
    );
}
