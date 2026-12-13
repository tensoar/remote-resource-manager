import React, {useMemo, useRef, useState} from "react";
import {Pressable, Platform, ScrollView, StyleSheet, Text, useWindowDimensions, View} from "react-native";
import Svg, {Line, Path, Text as SvgText, Defs, LinearGradient, Stop, Circle} from "react-native-svg";
import {ChevronLeft, ChevronRight} from "lucide-react-native";
import {formatClockTime, formatDateTimeShort} from "@rsm/shared-all";
import {useSettings} from "@/hooks/useSettings";
import {useAppTheme} from "@/theme/useAppTheme";

export interface ChartSeries {
    name: string;
    color: string;
    points: {ts: number; value: number}[];
}

interface LineChartProps {
    series: ChartSeries[];
    height?: number;
    /** 是否显示图例 */
    showLegend?: boolean;
    /** 是否用面积填充（beszel 风格渐变） */
    fillArea?: boolean;
    /** 单位（仅用于 tooltip / 图例数值后缀） */
    unit?: string;
}

/** 绘图区内边距：左侧留给 Y 轴刻度，底部留给 X 轴时间刻度 */
const PAD = {l: 40, r: 12, t: 12, b: 22};
/** tooltip 单行高度 / 头部高度 / 上下内边距，用于估算可见行数 */
const TIP_ROW_H = 18;
const TIP_HEADER_H = 24;
const TIP_PADDING_V = 16;
/** 一天的毫秒数，超过该跨度 X 轴/tooltip 显示日期 */
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * 轻量 SVG 折线图组件，基于 react-native-svg，双端（web/app）通用。
 * 特性：标准横纵坐标轴 + 网格线、鼠标/触摸跟随显示数值、单行可横向滚动的图例。
 */
export default function LineChart({series, height = 200, showLegend = true, fillArea = true, unit = ''}: LineChartProps) {
    const [boxWidth, setBoxWidth] = useState(0);
    const [activeIdx, setActiveIdx] = useState<number | null>(null);
    const [tipH, setTipH] = useState(0);
    const wrapRef = useRef<View>(null);
    const originX = useRef(0);
    const {height: windowHeight} = useWindowDimensions();
    const {t} = useSettings();
    const {colors, isDark} = useAppTheme();

    const W = boxWidth > 0 ? boxWidth : 600;
    const innerW = Math.max(10, W - PAD.l - PAD.r);
    const innerH = Math.max(10, height - PAD.t - PAD.b);

    // ===== 数据预处理 =====
    const {times, minTs, maxTs, yMin, yMax, yTicks, xTicks} = useMemo(() => {
        const allTimes: number[] = [];
        let lo = Infinity, hi = -Infinity;
        for (const s of series) {
            for (const p of s.points) {
                allTimes.push(p.ts);
                if (p.value < lo) lo = p.value;
                if (p.value > hi) hi = p.value;
            }
        }
        // 同一时间戳只保留一份（各系列共享时间轴）
        const uniq = Array.from(new Set(allTimes)).sort((a, b) => a - b);
        if (uniq.length === 0) {
            return {times: [], minTs: 0, maxTs: 1, yMin: 0, yMax: 1, yTicks: [0, 1], xTicks: [] as {ts: number; text: string}[]};
        }
        if (!isFinite(lo)) lo = 0;
        if (!isFinite(hi)) hi = 1;
        const scale = niceScale(lo, hi, 4);

        // X 轴刻度：4 等分
        const xCount = 4;
        const xTicks: {ts: number; text: string}[] = [];
        for (let i = 0; i < xCount; i++) {
            const ts = uniq[0] + (uniq[uniq.length - 1] - uniq[0]) * (i / (xCount - 1));
            xTicks.push({ts, text: formatClockTime(ts)});
        }
        return {times: uniq, minTs: uniq[0], maxTs: uniq[uniq.length - 1], yMin: scale.min, yMax: scale.max, yTicks: scale.ticks, xTicks};
    }, [series]);

    const tsToX = (ts: number) => PAD.l + ((ts - minTs) / (maxTs - minTs || 1)) * innerW;
    const valToY = (v: number) => PAD.t + (1 - (v - yMin) / (yMax - yMin || 1)) * innerH;

    // 跨度超过 1 天时时间刻度带上日期，否则只显示时分秒
    const spanMs = maxTs - minTs;
    const formatTick = (ts: number) => (spanMs > DAY_MS ? formatDateTimeShort(ts) : formatClockTime(ts));

    // ===== 路径 =====
    const {paths, areas, latest} = useMemo(() => {
        const latest: Record<string, number> = {};
        const paths = series.map(s => {
            const pts = s.points.map(p => ({x: tsToX(p.ts), y: valToY(p.value)}));
            if (s.points.length > 0) latest[s.name] = s.points[s.points.length - 1].value;
            return {name: s.name, color: s.color, d: smoothPath(pts)};
        });
        const areas = fillArea ? series.map(s => {
            const pts = s.points.map(p => ({x: tsToX(p.ts), y: valToY(p.value)}));
            if (pts.length < 2) return {name: s.name, d: ''};
            const lineD = smoothPath(pts);
            const baselineY = PAD.t + innerH;
            const firstX = pts[0].x, lastX = pts[pts.length - 1].x;
            return {name: s.name, d: `${lineD} L ${lastX.toFixed(1)} ${baselineY} L ${firstX.toFixed(1)} ${baselineY} Z`};
        }) : [];
        return {paths, areas, latest};
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [series, fillArea, W, height, minTs, maxTs, yMin, yMax]);

    // ===== 交互：跟随指针显示数值 =====
    const pickIndex = (clientX: number) => {
        if (times.length === 0) return;
        const relX = clientX - originX.current - PAD.l;
        if (relX < -12 || relX > innerW + 12) { setActiveIdx(null); return; }
        const ratio = Math.max(0, Math.min(1, relX / innerW));
        const ts = minTs + ratio * (maxTs - minTs);
        let best = 0, bestDiff = Infinity;
        for (let i = 0; i < times.length; i++) {
            const d = Math.abs(times[i] - ts);
            if (d < bestDiff) { bestDiff = d; best = i; }
        }
        setActiveIdx(best);
    };

    const handleMouseMove = (e: any) => {
        const clientX = e?.nativeEvent?.clientX ?? e?.clientX;
        if (clientX == null) return;
        pickIndex(clientX);
    };

    const handleTouch = (e: any) => {
        // web 用 clientX（视口坐标），原生用 pageX（窗口坐标），均与 measureInWindow 的 originX 同源
        const raw = Platform.OS === 'web'
            ? (e?.nativeEvent?.clientX ?? e?.nativeEvent?.pageX)
            : (e?.nativeEvent?.pageX ?? e?.nativeEvent?.locationX);
        if (raw == null) return;
        pickIndex(raw);
    };

    const handleLayout = (e: any) => {
        setBoxWidth(e.nativeEvent.layout.width);
        // 记录容器在页面中的 x 坐标，用于把鼠标 clientX 换算为图内坐标
        requestAnimationFrame(() => {
            wrapRef.current?.measureInWindow?.((x: number) => { originX.current = x; });
        });
    };

    if (series.length === 0 || paths.length === 0 || times.length === 0) {
        return (
            <View style={{height, alignItems: 'center', justifyContent: 'center'}}>
                <Text className="text-xs" style={{color: colors.textMuted}}>{t('暂无数据')}</Text>
            </View>
        );
    }

    const fmtVal = (v: number) => {
        if (Math.abs(v) >= 10000) return (v / 1000).toFixed(1) + 'k';
        if (Math.abs(v) >= 100) return v.toFixed(0);
        if (Math.abs(v) >= 10) return v.toFixed(1);
        return v.toFixed(2);
    };

    // ===== tooltip 内容 =====
    const activeTs = activeIdx != null ? times[activeIdx] : null;
    const tooltipItems = activeTs != null
        ? series.map(s => {
            const p = s.points.find(pt => pt.ts === activeTs);
            return {name: s.name, color: s.color, value: p?.value};
        }).filter(i => i.value !== undefined) as {name: string; color: string; value: number}[]
        : [];
    const sortedItems = tooltipItems.slice().sort((a, b) => b.value - a.value);

    // 单列在图表高度内能放下的行数；超过后改为两列，并利用屏幕高度尽量多展示
    const chartRows = Math.max(4, Math.floor((height - TIP_HEADER_H - TIP_PADDING_V) / TIP_ROW_H));
    const screenRows = Math.max(chartRows, Math.floor((Math.min(windowHeight * 0.72, 720) - TIP_HEADER_H - TIP_PADDING_V) / TIP_ROW_H));
    const twoColumns = sortedItems.length > chartRows;
    const maxVisible = twoColumns ? screenRows * 2 : screenRows;
    const shownItems = sortedItems.slice(0, maxVisible);
    const restCount = sortedItems.length - shownItems.length;
    const splitAt = Math.ceil(shownItems.length / 2);
    const leftItems = twoColumns ? shownItems.slice(0, splitAt) : shownItems;
    const rightItems = twoColumns ? shownItems.slice(splitAt) : [];
    // 两列时列宽收窄，label 与 value 的间距约为原来的 1/2；单列同样收紧
    const tipWidth = twoColumns ? Math.min(320, Math.max(280, W - 4)) : 180;

    const activeX = activeTs != null ? tsToX(activeTs) : 0;
    // 默认显示在指针右侧，右侧空间不足时翻转到左侧，并夹在图表宽度内
    let tooltipLeft = activeX + 10;
    if (tooltipLeft + tipWidth > W - 2) {
        tooltipLeft = activeX - tipWidth - 10;
    }
    tooltipLeft = Math.max(2, Math.min(W - tipWidth - 2, tooltipLeft));
    // 浮层过高时向上翻转，尽量完整落在图表高度内；
    // 仍超出时允许溢出到卡片外（容器 overflow visible + 卡片 hover 抬层），不再被裁剪
    const tipTop = tipH > 0 && PAD.t + tipH > height - 2
        ? Math.max(2, height - tipH - 4)
        : PAD.t;

    const renderTipItem = (it: {name: string; color: string; value: number}) => (
        <View
            key={`tt-${it.name}`}
            style={{flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', height: TIP_ROW_H}}
        >
            <View style={{flexDirection: 'row', alignItems: 'center', flex: 1, marginRight: 6, minWidth: 0}}>
                <View style={{width: 7, height: 7, borderRadius: 4, backgroundColor: it.color, marginRight: 5}} />
                <Text className="text-[12px]" style={{color: colors.textSecondary}} numberOfLines={1}>{it.name}</Text>
            </View>
            <Text className="text-[12px] font-medium" style={{color: colors.text}}>{fmtVal(it.value)}{unit}</Text>
        </View>
    );

    // web 端鼠标跟随（react-native-web 会透传 onMouseMove / onMouseLeave）
    const webMouseProps = {
        onMouseMove: handleMouseMove,
        onMouseLeave: () => setActiveIdx(null),
    } as any;

    return (
        <View style={{width: '100%', overflow: 'visible'}}>
            {showLegend && (
                <LegendRow series={series} latest={latest} unit={unit} colors={colors} />
            )}

            <View
                ref={wrapRef}
                onLayout={handleLayout}
                style={{width: '100%', height, overflow: 'visible'}}
                {...webMouseProps}
            >
                <Svg width="100%" height={height} viewBox={`0 0 ${W} ${height}`}>
                    <Defs>
                        {series.map((s, idx) => (
                            <LinearGradient key={`grad-${idx}`} id={`grad-${idx}`} x1="0" y1="0" x2="0" y2="1">
                                <Stop offset="0%" stopColor={s.color} stopOpacity={0.28} />
                                <Stop offset="100%" stopColor={s.color} stopOpacity={0.02} />
                            </LinearGradient>
                        ))}
                    </Defs>

                    {/* 水平网格线 + Y 轴刻度值 */}
                    {yTicks.map((v, i) => {
                        const y = PAD.t + (1 - (v - yMin) / (yMax - yMin || 1)) * innerH;
                        return (
                            <React.Fragment key={`gy-${i}`}>
                                <Line x1={PAD.l} y1={y} x2={PAD.l + innerW} y2={y} stroke={colors.chartGrid} strokeWidth={1} strokeDasharray="3 3" />
                                <SvgText x={PAD.l - 5} y={y + 4} fontSize={12} fill={colors.chartAxis} textAnchor="end">
                                    {fmtVal(v)}
                                </SvgText>
                            </React.Fragment>
                        );
                    })}

                    {/* Y 轴线 / X 轴线 */}
                    <Line x1={PAD.l} y1={PAD.t} x2={PAD.l} y2={PAD.t + innerH} stroke={colors.borderStrong} strokeWidth={1} />
                    <Line x1={PAD.l} y1={PAD.t + innerH} x2={PAD.l + innerW} y2={PAD.t + innerH} stroke={colors.borderStrong} strokeWidth={1} />

                    {/* 面积填充 */}
                    {areas.map((a, idx) => (
                        a.d ? <Path key={`area-${a.name}`} d={a.d} fill={`url(#grad-${idx})`} /> : null
                    ))}

                    {/* 折线 */}
                    {paths.map(p => (
                        <Path key={`line-${p.name}`} d={p.d} fill="none" stroke={p.color} strokeWidth={1.8} strokeLinejoin="round" strokeLinecap="round" />
                    ))}

                    {/* X 轴时间刻度（跨度超过 1 天自动带日期） */}
                    {xTicks.map((t, i) => (
                        <SvgText
                            key={`xt-${i}`}
                            x={tsToX(t.ts)}
                            y={height - 5}
                            fontSize={12}
                            fill={colors.chartAxis}
                            textAnchor={i === 0 ? 'start' : i === xTicks.length - 1 ? 'end' : 'middle'}
                        >
                            {formatTick(t.ts)}
                        </SvgText>
                    ))}

                    {/* 悬停竖线与数据点 */}
                    {activeTs != null && (
                        <>
                            <Line x1={activeX} y1={PAD.t} x2={activeX} y2={PAD.t + innerH} stroke={colors.chartAxis} strokeWidth={1} strokeDasharray="3 3" />
                            {shownItems.map(it => {
                                const s = series.find(x => x.name === it.name);
                                const p = s?.points.find(pt => pt.ts === activeTs);
                                if (!p) return null;
                                return <Circle key={`pt-${it.name}`} cx={activeX} cy={valToY(p.value)} r={3.2} fill={colors.card} stroke={it.color} strokeWidth={2} />;
                            })}
                        </>
                    )}
                </Svg>

                {/* 触摸/点击定位层：使用 Pressable 而非 responder，避免抢占页面滚动手势 */}
                <Pressable
                    style={StyleSheet.absoluteFill}
                    onPress={handleTouch}
                />

                {/* 跟随指针的数值浮层 */}
                {activeTs != null && shownItems.length > 0 && (
                    <View
                        pointerEvents="none"
                        onLayout={e => setTipH(e.nativeEvent.layout.height)}
                        style={{
                            position: 'absolute',
                            left: tooltipLeft,
                            top: tipTop,
                            width: tipWidth,
                            backgroundColor: colors.card,
                            borderRadius: 8,
                            borderWidth: 1,
                            borderColor: colors.borderStrong,
                            paddingHorizontal: 10,
                            paddingVertical: 8,
                            shadowColor: '#000000',
                            shadowOpacity: isDark ? 0.35 : 0.12,
                            shadowRadius: 8,
                            shadowOffset: {width: 0, height: 3},
                            zIndex: 30,
                            elevation: 30,
                        }}
                    >
                        <Text className="text-[12px]" style={{color: colors.textMuted, height: TIP_HEADER_H - 6, lineHeight: 18}}>
                            {formatTick(activeTs)}
                        </Text>
                        <View style={{flexDirection: 'row', gap: twoColumns ? 16 : 0}}>
                            <View style={{flex: 1, minWidth: 0}}>
                                {leftItems.map(renderTipItem)}
                            </View>
                            {twoColumns && (
                                <View style={{flex: 1, minWidth: 0}}>
                                    {rightItems.map(renderTipItem)}
                                </View>
                            )}
                        </View>
                        {restCount > 0 && (
                            <Text className="text-[11px]" style={{color: colors.textMuted, marginTop: 2}}>{t('其余 {count} 项', {count: restCount})}</Text>
                        )}
                    </View>
                )}
            </View>
        </View>
    );
}

/**
 * 单行图例：超出宽度时用左右箭头横向滚动。
 */
function LegendRow({series, latest, unit, colors}: {
    series: ChartSeries[];
    latest: Record<string, number>;
    unit: string;
    colors: ReturnType<typeof useAppTheme>['colors'];
}) {
    const scrollRef = useRef<ScrollView>(null);
    const [scrollX, setScrollX] = useState(0);
    const [contentW, setContentW] = useState(0);
    const [viewW, setViewW] = useState(0);

    const canLeft = scrollX > 2;
    const canRight = scrollX < contentW - viewW - 2;

    const scrollBy = (dx: number) => {
        const next = Math.max(0, Math.min(contentW - viewW, scrollX + dx));
        scrollRef.current?.scrollTo({x: next, animated: true});
    };

    const fmtVal = (v: number) => {
        if (Math.abs(v) >= 10000) return (v / 1000).toFixed(1) + 'k';
        if (Math.abs(v) >= 100) return v.toFixed(0);
        if (Math.abs(v) >= 10) return v.toFixed(1);
        return v.toFixed(2);
    };

    return (
        <View className="flex-row items-center" style={{marginBottom: 4}}>
            <Pressable
                onPress={() => scrollBy(-160)}
                disabled={!canLeft}
                className="items-center justify-center"
                style={{width: 24, height: 22, opacity: canLeft ? 1 : 0.25}}
            >
                <ChevronLeft size={15} color={colors.textMuted} />
            </Pressable>

            <ScrollView
                ref={scrollRef}
                horizontal
                showsHorizontalScrollIndicator={false}
                onScroll={e => setScrollX(e.nativeEvent.contentOffset.x)}
                onContentSizeChange={w => setContentW(w)}
                onLayout={e => setViewW(e.nativeEvent.layout.width)}
                style={{flex: 1}}
                contentContainerStyle={{alignItems: 'center'}}
            >
                <View className="flex-row items-center" style={{gap: 12, paddingHorizontal: 2}}>
                    {series.map(s => (
                        <View key={s.name} className="flex-row items-center" style={{height: 22}}>
                            <View style={{width: 8, height: 8, borderRadius: 4, backgroundColor: s.color, marginRight: 5}} />
                            <Text className="text-[12px]" style={{color: colors.textSecondary}}>
                                {s.name}{latest[s.name] !== undefined ? ` ${fmtVal(latest[s.name])}${unit}` : ''}
                            </Text>
                        </View>
                    ))}
                </View>
            </ScrollView>

            <Pressable
                onPress={() => scrollBy(160)}
                disabled={!canRight}
                className="items-center justify-center"
                style={{width: 24, height: 22, opacity: canRight ? 1 : 0.25}}
            >
                <ChevronRight size={15} color={colors.textMuted} />
            </Pressable>
        </View>
    );
}

/** 计算「好看」的刻度（1/2/5 × 10^n 步长） */
function niceScale(min: number, max: number, count: number): {min: number; max: number; ticks: number[]} {
    if (!isFinite(min) || !isFinite(max)) return {min: 0, max: 1, ticks: [0, 1]};
    if (max === min) {
        const base = Math.abs(max) || 1;
        max = max + base * 0.1;
        min = Math.max(0, min - base * 0.1);
    }
    const range = max - min;
    const rawStep = range / Math.max(1, count - 1);
    const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
    const norm = rawStep / mag;
    let step: number;
    if (norm <= 1) step = 1;
    else if (norm <= 2) step = 2;
    else if (norm <= 5) step = 5;
    else step = 10;
    step *= mag;
    const niceMin = Math.floor(min / step) * step;
    const niceMax = Math.ceil(max / step) * step;
    const ticks: number[] = [];
    for (let v = niceMin; v <= niceMax + step / 2; v += step) {
        ticks.push(Math.abs(v) < step / 1e6 ? 0 : v);
    }
    return {min: niceMin, max: niceMax, ticks};
}

/** 将点序列转为平滑曲线 path（Catmull-Rom 转贝塞尔） */
function smoothPath(pts: {x: number; y: number}[]): string {
    if (pts.length === 0) return '';
    if (pts.length === 1) return `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
    if (pts.length === 2) {
        return `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)} L ${pts[1].x.toFixed(1)} ${pts[1].y.toFixed(1)}`;
    }

    let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
    for (let i = 0; i < pts.length - 1; i++) {
        const p0 = pts[Math.max(0, i - 1)];
        const p1 = pts[i];
        const p2 = pts[i + 1];
        const p3 = pts[Math.min(pts.length - 1, i + 2)];

        const cp1x = p1.x + (p2.x - p0.x) / 6;
        const cp1y = p1.y + (p2.y - p0.y) / 6;
        const cp2x = p2.x - (p3.x - p1.x) / 6;
        const cp2y = p2.y - (p3.y - p1.y) / 6;

        d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
    }
    return d;
}
