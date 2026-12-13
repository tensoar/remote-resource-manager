import {useCallback, useEffect, useMemo, useState} from "react";
import {FlatList, ScrollView, Text, useWindowDimensions, View} from "react-native";
import {Typography} from "heroui-native";
import {formatBytes} from "@rsm/shared-all";
import AppButton from "@/components/AppButton";
import {createTextPager, TEXT_PAGE_BYTES, type TextPage, type TextPager} from "@/rest";
import {useSettings} from "@/hooks/useSettings";
import {useAppTheme} from "@/theme/useAppTheme";

const LINE_HEIGHT = 18;
/** 单字符近似宽度（12px 等宽字体），用于横向滚动宽度 */
const CHAR_WIDTH = 7.2;

/**
 * 大文本分页预览。
 * 只渲染当前页（约 128KB），按行虚拟化，避免整文件渲染导致卡死/闪退。
 */
export default function PagedTextPreview({agentId, filePath, size}: {
    agentId: number;
    filePath: string;
    size: number;
}) {
    const {t} = useSettings();
    const {colors} = useAppTheme();
    const {height: windowHeight} = useWindowDimensions();
    const bodyHeight = Math.min(460, Math.max(260, Math.round(windowHeight * 0.55)));
    const listHeight = Math.max(180, bodyHeight - 78);

    const [pager, setPager] = useState<TextPager | null>(null);
    const [starts, setStarts] = useState<number[]>([0]);
    const [index, setIndex] = useState(0);
    const [page, setPage] = useState<TextPage | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [reloadKey, setReloadKey] = useState(0);

    useEffect(() => {
        let alive = true;
        setLoading(true);
        setError("");
        setPage(null);
        setPager(null);
        setStarts([0]);
        setIndex(0);
        (async () => {
            const nextPager = await createTextPager(agentId, filePath, size);
            if (!alive) return;
            if (!nextPager) {
                setError(t("无法打开文件，请重试或下载后查看"));
                setLoading(false);
                return;
            }
            setPager(nextPager);
            const result = await nextPager.load(0);
            if (!alive) return;
            if (result.ok && result.page) {
                setPage(result.page);
            } else {
                setError(result.msg ? t(result.msg) : t("读取失败"));
            }
            setLoading(false);
        })();
        return () => {
            alive = false;
        };
    }, [agentId, filePath, size, reloadKey]);

    const loadAt = useCallback(async (start: number) => {
        if (!pager) return;
        setLoading(true);
        setError("");
        const result = await pager.load(start);
        if (result.ok && result.page) {
            setPage(result.page);
        } else {
            setError(result.msg ? t(result.msg) : t("读取失败"));
        }
        setLoading(false);
    }, [pager, t]);

    const total = pager?.total ?? size;
    const canPrev = index > 0;
    const canNext = !!page && page.end < total;

    const goPrev = () => {
        if (!canPrev) return;
        const nextIndex = index - 1;
        setIndex(nextIndex);
        void loadAt(starts[nextIndex]);
    };

    const goNext = () => {
        if (!page || !canNext) return;
        const nextStart = page.end;
        setStarts(prev => [...prev.slice(0, index + 1), nextStart]);
        setIndex(index + 1);
        void loadAt(nextStart);
    };

    const goFirst = () => {
        if (index === 0 && page?.start === 0) return;
        setStarts([0]);
        setIndex(0);
        void loadAt(0);
    };

    const lines = useMemo(() => (page?.text ?? "").split("\n"), [page]);
    const contentWidth = useMemo(() => {
        let maxLength = 0;
        for (const line of lines) {
            if (line.length > maxLength) maxLength = line.length;
        }
        return Math.min(20000, Math.max(600, Math.round(maxLength * CHAR_WIDTH) + 24));
    }, [lines]);

    return (
        <View style={{height: bodyHeight, gap: 8}}>
            <View style={{flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap"}}>
                <Typography style={{fontSize: 11, lineHeight: 16, color: colors.textSecondary}}>
                    {page
                        ? `${formatBytes(page.start, 1)} ~ ${formatBytes(page.end, 1)} / ${formatBytes(total, 1)}`
                        : t('共 {size}', {size: formatBytes(total, 1)})}
                </Typography>
                <View style={{flex: 1}} />
                <AppButton size="xs" variant="soft" isDisabled={!canPrev || loading} onPress={goPrev}>
                    {t('上一页')}
                </AppButton>
                <AppButton size="xs" variant="soft" isDisabled={!canNext || loading} onPress={goNext}>
                    {t('下一页')}
                </AppButton>
                <AppButton size="xs" variant="soft" isDisabled={(index === 0 && page?.start === 0) || loading} onPress={goFirst}>
                    {t('回到开头')}
                </AppButton>
            </View>

            <Typography style={{fontSize: 10, lineHeight: 14, color: colors.textMuted}}>
                {t('大文件分页预览，每页约 {pageSize} KB；长行可左右滑动，完整内容请下载或用系统应用打开。', {
                    pageSize: Math.round(TEXT_PAGE_BYTES / 1024),
                })}
            </Typography>

            <View style={{height: listHeight, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: 8, overflow: "hidden", backgroundColor: colors.codeBackground}}>
                {loading ? (
                    <View style={{flex: 1, alignItems: "center", justifyContent: "center"}}>
                        <Typography style={{fontSize: 12, color: colors.codeText}}>{t('加载中...')}</Typography>
                    </View>
                ) : error ? (
                    <View style={{flex: 1, alignItems: "center", justifyContent: "center", gap: 10, padding: 12}}>
                        <Typography style={{fontSize: 12, textAlign: "center", color: colors.codeText}}>{error}</Typography>
                        <AppButton size="xs" variant="soft" onPress={() => setReloadKey(k => k + 1)}>
                            {t('重试')}
                        </AppButton>
                    </View>
                ) : (
                    <ScrollView
                        horizontal
                        style={{height: listHeight}}
                        contentContainerStyle={{height: listHeight}}
                        showsHorizontalScrollIndicator
                    >
                        <FlatList
                            style={{width: contentWidth, height: listHeight}}
                            data={lines}
                            keyExtractor={(_, i) => String(i)}
                            renderItem={({item}) => (
                                <Text
                                    numberOfLines={1}
                                    style={{
                                        fontSize: 12,
                                        lineHeight: LINE_HEIGHT,
                                        fontFamily: "monospace",
                                        color: colors.codeText,
                                    }}
                                >
                                    {item || " "}
                                </Text>
                            )}
                            getItemLayout={(_, i) => ({length: LINE_HEIGHT, offset: LINE_HEIGHT * i, index: i})}
                            initialNumToRender={80}
                            maxToRenderPerBatch={120}
                            windowSize={21}
                            contentContainerStyle={{padding: 8}}
                            showsVerticalScrollIndicator
                        />
                    </ScrollView>
                )}
            </View>
        </View>
    );
}
