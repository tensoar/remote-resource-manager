import React, {useCallback, useEffect, useRef, useState} from "react";
import type {JSX} from "react";
import {FlatList, Image, Modal, Platform, Pressable, ScrollView, TextInput, useWindowDimensions, View} from "react-native";
import {Card, Separator, Typography} from "heroui-native";
import AppButton from "@/components/AppButton";
import {useAgent} from "@/hooks/useAgent";
import {OverviewCard} from "@/components/MonitorPanel";
import FilePreview from "@/components/FilePreview";
import PagedTextPreview from "@/components/PagedTextPreview";
import * as DocumentPicker from "expo-document-picker";
import * as Sharing from "expo-sharing";
import * as FS from "expo-file-system/legacy";
import * as IntentLauncher from "expo-intent-launcher";
import {RestHub, WebdavClient, LARGE_TEXT_MAX_BYTES, LARGE_TEXT_PREVIEW_BYTES} from "@/rest";
import {MessageHub} from "@/util";
import {IFileEntry, ILatestSnapshot, formatBytes, formatDateTime} from "@rsm/shared-all";
import {Folder, File, ArrowLeft, Download, Trash2, Upload, Plus, Pencil, Eye, X, ChevronRight, MoreHorizontal, Share2} from "lucide-react-native";
import type {ActionMenuRect} from "@/components/ActionMenu";
import {ConfirmDialog, type ConfirmState} from "@/components/ConfirmDialog";

const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'ico', 'avif'];
const TEXT_EXT = [
    'txt', 'log', 'md', 'json', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'css', 'html', 'htm', 'xml',
    'yml', 'yaml', 'ini', 'conf', 'sh', 'bash', 'py', 'java', 'go', 'rs', 'c', 'cpp', 'h', 'hpp', 'sql', 'csv', 'toml',
];

function extOf(name: string): string {
    const i = name.lastIndexOf('.');
    return i >= 0 ? name.slice(i + 1).toLowerCase() : '';
}

/**
 * 按扩展名推断 MIME 类型。
 * Android 的 ACTION_VIEW 需要准确的 MIME 才能匹配到能打开该类型的应用，
 * 给 '*' + '/*' 时系统往往只弹「分享」而不是「打开」。
 */
const MIME_MAP: Record<string, string> = {
    pdf: 'application/pdf',
    txt: 'text/plain', log: 'text/plain', md: 'text/plain', csv: 'text/plain',
    json: 'application/json', xml: 'application/xml',
    doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xls: 'application/vnd.ms-excel',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ppt: 'application/vnd.ms-powerpoint',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    zip: 'application/zip', rar: 'application/x-rar-compressed', '7z': 'application/x-7z-compressed',
    tar: 'application/x-tar', gz: 'application/gzip',
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif',
    webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml', avif: 'image/avif',
    mp4: 'video/mp4', mkv: 'video/x-matroska', avi: 'video/x-msvideo', mov: 'video/quicktime',
    webm: 'video/webm', flv: 'video/x-flv',
    mp3: 'audio/mpeg', wav: 'audio/wav', flac: 'audio/flac', aac: 'audio/aac', m4a: 'audio/mp4', ogg: 'audio/ogg',
    apk: 'application/vnd.android.package-archive',
    epub: 'application/epub+zip',
};

function mimeOf(name: string): string {
    return MIME_MAP[extOf(name)] || '*/*';
}

function joinPath(dir: string, name: string): string {
    return (dir === '/' ? `/${name}` : `${dir}/${name}`).replace(/\/+/g, '/');
}

/** 操作菜单中的一行 */
function MenuRow({icon, label, danger, onPress}: {
    icon: React.ReactNode; label: string; danger?: boolean; onPress: () => void;
}) {
    const [pressed, setPressed] = useState(false);
    return (
        <Pressable
            onPress={onPress}
            onPressIn={() => setPressed(true)}
            onPressOut={() => setPressed(false)}
            style={{
                flexDirection: 'row', alignItems: 'center', gap: 9,
                paddingHorizontal: 12, paddingVertical: 10,
                backgroundColor: pressed ? '#f5f7fa' : 'transparent',
            }}
        >
            {icon}
            <Typography style={{fontSize: 13}} className={danger ? 'text-red-500' : 'text-gray-700'}>
                {label}
            </Typography>
        </Pressable>
    );
}

type DialogState = { mode: 'mkdir' | 'rename'; title: string; initial: string; entry?: IFileEntry } | null;
type PreviewState =
    | { name: string; kind: 'text'; content?: string }
    | { name: string; kind: 'image'; uri: string; headers?: Record<string, string> }
    | { name: string; kind: 'file'; uri: string }
    | { name: string; kind: 'pagedText'; agentId: number; path: string; size: number }
    | null;

/** 文件行：桌面悬停高亮，移动端点击进入/预览；操作收进「…」菜单 */
function FileRow({item, onOpen, onMore}: {
    item: IFileEntry;
    onOpen: (e: IFileEntry) => void;
    onMore: (e: IFileEntry, rect?: ActionMenuRect) => void;
}) {
    const [hover, setHover] = useState(false);
    const moreRef = useRef<View>(null);
    return (
        <View
            {...({onMouseEnter: () => setHover(true), onMouseLeave: () => setHover(false)} as any)}
            style={{
                flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
                paddingVertical: 9, paddingHorizontal: 8, borderRadius: 10, marginBottom: 2,
                backgroundColor: hover ? '#f6f8fb' : 'transparent',
            }}
        >
            <Pressable onPress={() => onOpen(item)} className="flex flex-row items-center gap-2.5 flex-1 min-w-0">
                <View
                    style={{
                        width: 34, height: 34, borderRadius: 9, alignItems: 'center', justifyContent: 'center',
                        backgroundColor: item.isDirectory ? '#fef3c7' : '#eef2f7',
                    }}
                >
                    {item.isDirectory ? <Folder size={18} color="#d97706" /> : <File size={18} color="#64748b" />}
                </View>
                <View className="flex-1 min-w-0">
                    <Typography className="text-sm font-medium text-gray-800 truncate">{item.name}</Typography>
                    <Typography className="text-gray-400" style={{fontSize: 11, lineHeight: 15}}>
                        {item.isDirectory ? '目录' : formatBytes(item.size, 1)} · {formatDateTime(item.modified)}
                    </Typography>
                </View>
            </Pressable>
            <View className="flex flex-row items-center gap-0.5">
                <Pressable
                    ref={moreRef}
                    onPress={() => {
                        const node = moreRef.current;
                        if (node?.measureInWindow) {
                            // 以按钮实际位置锚定菜单，避免固定位置导致与点击处偏移过大
                            node.measureInWindow((x, y, w, h) => onMore(item, {x, y, width: w, height: h}));
                        } else {
                            onMore(item);
                        }
                    }}
                    hitSlop={8}
                    style={{width: 32, height: 32, alignItems: 'center', justifyContent: 'center', borderRadius: 8}}
                >
                    <MoreHorizontal size={17} color="#64748b" />
                </Pressable>
                {item.isDirectory && <ChevronRight size={14} color="#cbd5e1" />}
            </View>
        </View>
    );
}

export default function ExploreTab(): JSX.Element {
    const {selectedAgent} = useAgent();
    const [currentPath, setCurrentPath] = useState<string>('/');
    const [entries, setEntries] = useState<IFileEntry[]>([]);
    const [parent, setParent] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [dialog, setDialog] = useState<DialogState>(null);
    /** 统一二次确认弹窗 */
    const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);
    const [inputText, setInputText] = useState('');
    const [preview, setPreview] = useState<PreviewState>(null);
    const [latest, setLatest] = useState<ILatestSnapshot | null>(null);
    /** 当前打开操作菜单的文件及触发按钮位置（rect 为空时回退到底部弹出） */
    const [actionTarget, setActionTarget] = useState<{entry: IFileEntry; rect: ActionMenuRect | null} | null>(null);
    /** 面包屑横向滚动容器 */
    const crumbRef = useRef<ScrollView>(null);
    const {width: winW, height: winH} = useWindowDimensions();

    // 路径变化后把面包屑滚到最右，保证当前层级始终可见
    useEffect(() => {
        const t = setTimeout(() => crumbRef.current?.scrollToEnd({animated: false}), 60);
        return () => clearTimeout(t);
    }, [currentPath]);

    const load = useCallback(async (path: string) => {
        if (!selectedAgent) return;
        setLoading(true);
        try {
            const res = await WebdavClient.listDir(selectedAgent.id!, path);
            if (res.ok) {
                setEntries(res.entries ?? []);
                setParent(res.parent ?? null);
                setCurrentPath(res.path || '/');
            } else {
                MessageHub.emitNotifier('error', res.msg || '目录读取失败');
            }
        } finally {
            setLoading(false);
        }
    }, [selectedAgent]);

    useEffect(() => {
        if (selectedAgent) {
            load('/');
        }
    }, [selectedAgent, load]);

    // 概要卡数据：文件页也展示与概览一致的风格概要
    useEffect(() => {
        if (!selectedAgent) return;
        let alive = true;
        const tick = async () => {
            const res = await RestHub.getLatestSnapshot(selectedAgent.id!);
            if (alive && res.isOk() && res.data) setLatest(res.data);
        };
        tick();
        const timer = setInterval(tick, 5000);
        return () => {
            alive = false;
            clearInterval(timer);
        };
    }, [selectedAgent]);

    const downloadEntry = async (entry: IFileEntry) => {
        if (Platform.OS !== 'web') {
            MessageHub.emitNotifier('info', '移动端暂不支持直接下载，请在 Web 端操作');
            return;
        }
        const blob = await WebdavClient.fetchBlob(selectedAgent!.id!, entry.path);
        if (!blob) {
            MessageHub.emitNotifier('error', '下载失败');
            return;
        }
        const g: any = globalThis;
        const url = g.URL.createObjectURL(blob);
        const a = g.document.createElement('a');
        a.href = url;
        a.download = entry.name;
        a.click();
        g.URL.revokeObjectURL(url);
    };

    /** 预览：图片直接展示，文本读取内容，其余提示下载 */
    const previewEntry = async (entry: IFileEntry) => {
        const ext = extOf(entry.name);
        const isTextFile = TEXT_EXT.includes(ext) || !ext;

        // 大文本：分页预览，避免整文件读入/渲染导致卡死或闪退
        if (isTextFile) {
            if (entry.size > LARGE_TEXT_MAX_BYTES) {
                MessageHub.emitNotifier('info', `文件超过 ${Math.round(LARGE_TEXT_MAX_BYTES / 1024 / 1024)}MB，请下载后查看`);
                return;
            }
            if (entry.size > LARGE_TEXT_PREVIEW_BYTES) {
                setPreview({
                    name: entry.name,
                    kind: 'pagedText',
                    agentId: selectedAgent!.id!,
                    path: entry.path,
                    size: entry.size,
                });
                return;
            }
        }

        // Web：统一交给 @file-viewer 预览（PDF/Office/图片/压缩包/文本等）
        if (Platform.OS === 'web') {
            if (entry.size > 100 * 1024 * 1024) {
                MessageHub.emitNotifier('info', '文件超过 100MB，请下载后查看');
                return;
            }
            const blob = await WebdavClient.fetchBlob(selectedAgent!.id!, entry.path);
            if (!blob) {
                MessageHub.emitNotifier('error', '预览失败');
                return;
            }
            const url = (globalThis as any).URL.createObjectURL(blob);
            setPreview({name: entry.name, kind: 'file', uri: url});
            return;
        }
        // 移动端：图片/文本内嵌预览，其余交给系统应用打开
        if (IMAGE_EXT.includes(ext)) {
            setPreview({
                name: entry.name,
                kind: 'image',
                uri: WebdavClient.downloadUrl(selectedAgent!.id!, entry.path),
            });
            return;
        }
        if (isTextFile) {
            const res = await WebdavClient.readText(selectedAgent!.id!, entry.path);
            if (!res.ok) {
                MessageHub.emitNotifier('error', res.msg || '读取文件失败');
                return;
            }
            setPreview({name: entry.name, kind: 'text', content: res.content || ''});
            return;
        }
        void openWithSystemApp(entry);
    };

    /** 下载到缓存，返回本地 uri；失败返回 null */
    const cacheFile = async (entry: IFileEntry): Promise<string | null> => {
        try {
            // 用路径做文件名，避免同名不同目录的文件互相覆盖
            const safeName = entry.path.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-80);
            const dest = `${FS.cacheDirectory}${safeName || encodeURIComponent(entry.name)}`;
            const info = await FS.getInfoAsync(dest);
            if (info.exists && (info as any).size === entry.size) return dest;
            const dl = await FS.downloadAsync(
                WebdavClient.downloadUrl(selectedAgent!.id!, entry.path),
                dest,
            );
            return dl.uri;
        } catch (e: any) {
            MessageHub.emitNotifier('error', e?.message || '下载失败');
            return null;
        }
    };

    /**
     * 移动端：用系统应用「打开」文件（预览），而不是弹分享面板。
     * Android 走 ACTION_VIEW + content:// URI（需要临时读权限）；
     * iOS 没有等价的 intent 机制，退回系统分享/快速查看。
     */
    const openWithSystemApp = async (entry: IFileEntry) => {
        const uri = await cacheFile(entry);
        if (!uri) return;
        if (Platform.OS === 'android') {
            try {
                // file:// 不能直接跨应用暴露（FileUriExposedException），必须转 content://
                const contentUri = await FS.getContentUriAsync(uri);
                await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
                    data: contentUri,
                    type: mimeOf(entry.name),
                    flags: 1, // FLAG_GRANT_READ_URI_PERMISSION
                });
                return;
            } catch (e: any) {
                // 设备上没有能打开该类型的应用
                MessageHub.emitNotifier('info', '没有可打开该类型的应用，已转为分享');
            }
        }
        if (await Sharing.isAvailableAsync()) {
            await Sharing.shareAsync(uri, {dialogTitle: entry.name, mimeType: mimeOf(entry.name)});
        } else {
            MessageHub.emitNotifier('info', `文件已保存到: ${uri}`);
        }
    };

    /** 移动端：分享文件（显式入口，与「打开」区分开） */
    const shareEntry = async (entry: IFileEntry) => {
        if (Platform.OS === 'web') {
            MessageHub.emitNotifier('info', 'Web 端请使用下载');
            return;
        }
        const uri = await cacheFile(entry);
        if (!uri) return;
        try {
            if (await Sharing.isAvailableAsync()) {
                await Sharing.shareAsync(uri, {dialogTitle: entry.name, mimeType: mimeOf(entry.name)});
            } else {
                MessageHub.emitNotifier('info', `当前设备不支持分享，文件已保存到: ${uri}`);
            }
        } catch (e: any) {
            MessageHub.emitNotifier('error', e?.message || '分享失败');
        }
    };

    const openEntry = (entry: IFileEntry) => {
        if (entry.isDirectory) {
            load(entry.path);
        } else {
            void previewEntry(entry);
        }
    };

    const handleDelete = (entry: IFileEntry) => {
        setConfirmState({
            title: '删除确认',
            message: `确定删除 ${entry.name} 吗？此操作不可恢复。`,
            confirmText: '删除',
            danger: true,
            onConfirm: async () => {
                const res = await WebdavClient.removeEntry(selectedAgent!.id!, entry.path);
                if (res.ok) {
                    MessageHub.emitNotifier('info', '已删除');
                    load(currentPath);
                } else {
                    MessageHub.emitNotifier('error', res.msg || '删除失败');
                }
            },
        });
    };

    const openDialog = (mode: 'mkdir' | 'rename', entry?: IFileEntry) => {
        setInputText(mode === 'rename' && entry ? entry.name : '');
        setDialog({
            mode,
            title: mode === 'mkdir' ? '新建目录' : '重命名',
            initial: mode === 'rename' && entry ? entry.name : '',
            entry,
        });
    };

    const submitDialog = async () => {
        const name = inputText.trim();
        if (!name) {
            MessageHub.emitNotifier('error', '名称不能为空');
            return;
        }
        if (name.includes('/') || name.includes('\\')) {
            MessageHub.emitNotifier('error', '名称不能包含路径分隔符');
            return;
        }
        if (!dialog) return;
        const target = dialog.mode === 'rename' && dialog.entry
            ? joinPath(dialog.entry.path.slice(0, dialog.entry.path.lastIndexOf('/')) || '/', name)
            : joinPath(currentPath, name);
        const res = dialog.mode === 'mkdir'
            ? await WebdavClient.makeDir(selectedAgent!.id!, target)
            : await WebdavClient.moveEntry(selectedAgent!.id!, dialog.entry!.path, target);
        if (res.ok) {
            MessageHub.emitNotifier('info', dialog.mode === 'mkdir' ? '已创建' : '已重命名');
            setDialog(null);
            load(currentPath);
        } else {
            MessageHub.emitNotifier('error', res.msg || '操作失败');
        }
    };

    const handleUpload = async () => {
        if (Platform.OS !== 'web') {
            // 移动端：系统文件选择器，PUT 原始文件到 WebDAV
            const pick = await DocumentPicker.getDocumentAsync({copyToCacheDirectory: true});
            if (pick.canceled || !pick.assets?.length) return;
            const asset = pick.assets[0];
            const res = await WebdavClient.putLocalFile(
                selectedAgent!.id!,
                currentPath,
                asset.uri,
                asset.name,
            );
            if (res.ok) {
                MessageHub.emitNotifier('info', '上传成功');
                load(currentPath);
            } else {
                MessageHub.emitNotifier('error', res.msg || '上传失败');
            }
            return;
        }
        const g: any = globalThis;
        const input = g.document.createElement('input');
        input.type = 'file';
        input.onchange = async () => {
            const file = input.files?.[0];
            if (!file) return;
            const res = await WebdavClient.putFile(selectedAgent!.id!, currentPath, file);
            if (res.ok) {
                MessageHub.emitNotifier('info', '上传成功');
                load(currentPath);
            } else {
                MessageHub.emitNotifier('error', res.msg || '上传失败');
            }
        };
        input.click();
    };

    const closePreview = () => {
        if (preview && (preview.kind === 'file' || preview.kind === 'image')
            && Platform.OS === 'web' && preview.uri.startsWith('blob:')) {
            (globalThis as any).URL.revokeObjectURL(preview.uri);
        }
        setPreview(null);
    };

    if (!selectedAgent) {
        return (
            <View className="flex-1 bg-background items-center justify-center p-6">
                <Typography className="text-sm text-gray-400">请先在「设置」中添加并选择客户端</Typography>
            </View>
        );
    }

    // 面包屑
    const segments = currentPath.split('/').filter(Boolean);
    const crumbs = segments.map((seg, i) => ({
        name: seg,
        path: '/' + segments.slice(0, i + 1).join('/'),
    }));

    // 操作菜单坐标：优先锚定到「…」按钮，超出屏幕时自动翻转/收敛
    const MENU_W = 190;
    const MENU_H = 28 + 6 * 40;
    const menuPos = (() => {
        const rect = actionTarget?.rect;
        if (!rect) {
            return {position: 'absolute' as const, right: 14, bottom: Platform.OS === 'web' ? 60 : 90};
        }
        let top = rect.y + rect.height + 6;
        if (top + MENU_H > winH - 12) top = Math.max(12, rect.y - MENU_H - 6);
        let left = rect.x + rect.width - MENU_W;
        left = Math.min(Math.max(12, left), Math.max(12, winW - MENU_W - 12));
        return {position: 'absolute' as const, top, left};
    })();

    return (
        <View className="flex-1 w-full mx-auto gap-4 pb-6">
            <OverviewCard snapshot={latest?.snapshot} staticInfo={latest?.staticInfo} />

            <Card className="flex-1 gap-2 p-3" style={{borderRadius: 12}}>
                {/* 工具栏：面包屑单行横向滚动 + 固定操作按钮 */}
                <View className="flex flex-row items-center gap-2">
                    <AppButton size="sm" variant="outline" onPress={() => parent && load(parent)} isDisabled={!parent}>
                        <ArrowLeft size={14} />
                    </AppButton>
                    {/* 面包屑：不换行，超宽时横向滚动，并自动定位到最右侧（当前层级） */}
                    <ScrollView
                        ref={crumbRef}
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        style={{flex: 1, minWidth: 0}}
                        contentContainerStyle={{alignItems: 'center'}}
                    >
                        <Pressable onPress={() => load('/')} style={{paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6}}>
                            <Typography className="text-gray-600" style={{fontSize: 12}}>根目录</Typography>
                        </Pressable>
                        {crumbs.map((c, i) => (
                            <React.Fragment key={c.path}>
                                <ChevronRight size={12} color="#cbd5e1" />
                                <Pressable onPress={() => load(c.path)} style={{paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, backgroundColor: i === crumbs.length - 1 ? '#eff6ff' : 'transparent'}}>
                                    <Typography className={i === crumbs.length - 1 ? 'text-blue-600 font-medium' : 'text-gray-600'} style={{fontSize: 12}} numberOfLines={1}>
                                        {c.name}
                                    </Typography>
                                </Pressable>
                            </React.Fragment>
                        ))}
                    </ScrollView>
                    <View className="flex flex-row gap-1 items-center">
                        <AppButton size="sm" variant="outline" onPress={() => openDialog('mkdir')}>
                            <Plus size={14} />
                        </AppButton>
                        <AppButton size="sm" variant="outline" onPress={handleUpload}>
                            <Upload size={14} />
                        </AppButton>
                        <AppButton size="sm" variant="outline" onPress={() => load(currentPath)}>
                            <Typography className="text-xs">刷新</Typography>
                        </AppButton>
                    </View>
                </View>
                <Separator variant="thin" />

                {loading ? (
                    <View className="py-10 items-center">
                        <Typography className="text-xs text-gray-400">加载中...</Typography>
                    </View>
                ) : (
                    <FlatList
                        data={entries}
                        keyExtractor={(item) => item.path}
                        renderItem={({item}) => (
                            <FileRow
                                item={item}
                                onOpen={openEntry}
                                onMore={(entry, rect) => setActionTarget({entry, rect: rect ?? null})}
                            />
                        )}
                        ListEmptyComponent={
                            <View className="py-10 items-center">
                                <Typography className="text-xs text-gray-400">空目录</Typography>
                            </View>
                        }
                    />
                )}
            </Card>

            {/* 新建目录 / 重命名 */}
            <Modal visible={!!dialog} transparent animationType="fade" onRequestClose={() => setDialog(null)}>
                <View style={{flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(15,23,42,0.35)', padding: 24}}>
                    <View style={{width: '100%', maxWidth: 400, backgroundColor: '#ffffff', borderRadius: 12, padding: 16, gap: 12}}>
                        <View className="flex flex-row items-center justify-between">
                            <Typography className="font-semibold text-gray-800" style={{fontSize: 14}}>{dialog?.title}</Typography>
                            <Pressable onPress={() => setDialog(null)} style={{padding: 4}}>
                                <X size={16} color="#64748b" />
                            </Pressable>
                        </View>
                        <TextInput
                            value={inputText}
                            onChangeText={setInputText}
                            placeholder="请输入名称"
                            placeholderTextColor="#c0c4cc"
                            autoFocus
                            style={{
                                height: 38, borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 8,
                                paddingHorizontal: 10, fontSize: 13, color: '#374151',
                            }}
                        />
                        <View className="flex flex-row justify-end gap-2">
                            <Pressable onPress={() => setDialog(null)} style={{paddingHorizontal: 14, paddingVertical: 7, borderRadius: 7, backgroundColor: '#f2f3f5'}}>
                                <Typography className="text-gray-500" style={{fontSize: 12}}>取消</Typography>
                            </Pressable>
                            <Pressable onPress={submitDialog} style={{paddingHorizontal: 14, paddingVertical: 7, borderRadius: 7, backgroundColor: '#3b82f6'}}>
                                <Typography className="font-medium text-white" style={{fontSize: 12}}>确定</Typography>
                            </Pressable>
                        </View>
                    </View>
                </View>
            </Modal>

            {/* 文件操作菜单（「…」触发，按按钮位置弹出，自动避让屏幕边缘） */}
            <Modal visible={!!actionTarget} transparent animationType="fade" statusBarTranslucent onRequestClose={() => setActionTarget(null)}>
                <Pressable
                    style={{flex: 1, backgroundColor: 'rgba(15,23,42,0.35)'}}
                    onPress={() => setActionTarget(null)}
                >
                    <Pressable
                        style={{
                            ...menuPos,
                            width: MENU_W,
                            backgroundColor: '#ffffff',
                            borderRadius: 12,
                            paddingVertical: 6,
                            shadowColor: '#0f172a', shadowOpacity: 0.16, shadowRadius: 16, shadowOffset: {width: 0, height: 6},
                            elevation: 12,
                        }}
                        onPress={(e) => e.stopPropagation?.()}
                    >
                        <View style={{paddingHorizontal: 12, paddingVertical: 6}}>
                            <Typography className="text-gray-400" style={{fontSize: 10}} numberOfLines={1}>
                                {actionTarget?.entry.name}
                            </Typography>
                        </View>
                        {!actionTarget?.entry.isDirectory && (
                            <MenuRow icon={<Eye size={15} color="#475569" />} label="打开/预览" onPress={() => {
                                const t = actionTarget!.entry;
                                setActionTarget(null);
                                void previewEntry(t);
                            }} />
                        )}
                        {!actionTarget?.entry.isDirectory && Platform.OS === 'web' && (
                            <MenuRow icon={<Download size={15} color="#475569" />} label="下载" onPress={() => {
                                const t = actionTarget!.entry;
                                setActionTarget(null);
                                void downloadEntry(t);
                            }} />
                        )}
                        {!actionTarget?.entry.isDirectory && Platform.OS !== 'web' && (
                            <MenuRow icon={<Share2 size={15} color="#475569" />} label="分享" onPress={() => {
                                const t = actionTarget!.entry;
                                setActionTarget(null);
                                void shareEntry(t);
                            }} />
                        )}
                        <MenuRow icon={<Pencil size={15} color="#475569" />} label="重命名" onPress={() => {
                            const t = actionTarget!.entry;
                            setActionTarget(null);
                            openDialog('rename', t);
                        }} />
                        <MenuRow icon={<Trash2 size={15} color="#ef4444" />} label="删除" danger onPress={() => {
                            const t = actionTarget!.entry;
                            setActionTarget(null);
                            handleDelete(t);
                        }} />
                    </Pressable>
                </Pressable>
            </Modal>

            {/* 统一二次确认（删除等破坏性操作） */}
            <ConfirmDialog state={confirmState} onClose={() => setConfirmState(null)} />

            {/* 文件预览（文本 / 图片，Web 与移动端通用） */}
            <Modal visible={!!preview} transparent animationType="fade" onRequestClose={closePreview}>
                <View style={{flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(15,23,42,0.35)', padding: 20}}>
                    <View style={{width: '100%', maxWidth: 820, maxHeight: '84%', backgroundColor: '#ffffff', borderRadius: 12, padding: 14, gap: 10}}>
                        <View className="flex flex-row items-center justify-between">
                            <Typography className="font-semibold text-gray-800" style={{fontSize: 14, flex: 1}} numberOfLines={1}>
                                {preview?.name}
                            </Typography>
                            <Pressable onPress={closePreview} style={{padding: 4}}>
                                <X size={16} color="#64748b" />
                            </Pressable>
                        </View>
                        {preview?.kind === 'pagedText' ? (
                            <PagedTextPreview
                                agentId={preview.agentId}
                                filePath={preview.path}
                                size={preview.size}
                            />
                        ) : preview?.kind === 'file' ? (
                            <FilePreview url={preview.uri} name={preview.name} />
                        ) : preview?.kind === 'image' ? (
                            <Image
                                source={{uri: preview.uri, headers: preview.headers}}
                                style={{width: '100%', height: 460, borderRadius: 8}}
                                resizeMode="contain"
                            />
                        ) : (
                            <ScrollView style={{flexGrow: 0}}>
                                <Typography className="text-gray-600" style={{fontSize: 12, lineHeight: 18, fontFamily: 'monospace'}}>
                                    {preview?.content}
                                </Typography>
                            </ScrollView>
                        )}
                    </View>
                </View>
            </Modal>
        </View>
    );
}
