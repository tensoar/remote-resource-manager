import React, {useCallback, useEffect, useState} from "react";
import type {JSX} from "react";
import {Alert, FlatList, Platform, View} from "react-native";
import {Card, Separator, Typography} from "heroui-native";
import AppButton from "@/components/AppButton";
import {useAgent} from "@/hooks/useAgent";
import AgentSelector from "@/components/AgentSelector";
import {RestHub} from "@/rest";
import {MessageHub} from "@/util";
import {IFileEntry} from "@rsm/shared-all";
import {Folder, File, ArrowLeft, Download, Trash2, Upload, Plus} from "lucide-react-native";

function fmtSize(bytes: number): string {
    if (bytes >= 1024 * 1024 * 1024) return (bytes / 1024 / 1024 / 1024).toFixed(1) + ' GB';
    if (bytes >= 1024 * 1024) return (bytes / 1024 / 1024).toFixed(1) + ' MB';
    if (bytes >= 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return bytes + ' B';
}

function fmtTime(ms: number): string {
    const d = new Date(ms);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export default function ExploreTab(): JSX.Element {
    const {selectedAgent} = useAgent();
    const [currentPath, setCurrentPath] = useState<string>('/');
    const [entries, setEntries] = useState<IFileEntry[]>([]);
    const [parent, setParent] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);

    const load = useCallback(async (path: string) => {
        if (!selectedAgent) return;
        setLoading(true);
        try {
            const res = await RestHub.listFiles(selectedAgent.id!, path);
            if (res.isOk() && res.data) {
                setEntries(res.data.entries);
                setParent(res.data.parent);
                setCurrentPath(res.data.path);
            } else {
                MessageHub.emitNotifier('error', res.msg);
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

    const openEntry = (entry: IFileEntry) => {
        if (entry.isDirectory) {
            load(entry.path);
        } else {
            // 下载文件
            if (Platform.OS === 'web') {
                window.open(RestHub.getFileDownloadUrl(selectedAgent!.id!, entry.path), '_blank');
            } else {
                MessageHub.emitNotifier('info', `下载功能请在 Web 端使用: ${entry.name}`);
            }
        }
    };

    const handleDelete = (entry: IFileEntry) => {
        Alert.alert('删除确认', `确定删除 ${entry.name} 吗？此操作不可恢复。`, [
            {text: '取消', style: 'cancel'},
            {text: '删除', style: 'destructive', onPress: async () => {
                const res = await RestHub.operateFile(selectedAgent!.id!, 'delete', entry.path);
                if (res.isOk() && res.data?.success) {
                    MessageHub.emitNotifier('info', '已删除');
                    load(currentPath);
                } else {
                    MessageHub.emitNotifier('error', res.data?.message || res.msg);
                }
            }},
        ]);
    };

    const handleMkdir = () => {
        if (Platform.OS === 'web') {
            const name = window.prompt('输入目录名');
            if (!name) return;
            const target = currentPath === '/' ? name : `${currentPath}/${name}`;
            void doMkdir(target);
            return;
        }
        Alert.prompt?.('新建目录', '输入目录名', (name) => {
            if (!name) return;
            const target = currentPath === '/' ? name : `${currentPath}/${name}`;
            void doMkdir(target);
        });
    };

    const doMkdir = async (target: string) => {
        const res = await RestHub.operateFile(selectedAgent!.id!, 'mkdir', target);
        if (res.isOk() && res.data?.success) {
            MessageHub.emitNotifier('info', '已创建');
            load(currentPath);
        } else {
            MessageHub.emitNotifier('error', res.data?.message || res.msg);
        }
    };

    if (!selectedAgent) {
        return (
            <View className="flex-1 bg-background items-center justify-center p-6">
                <Typography className="text-sm text-gray-400">请先在「设置」中添加并选择客户端</Typography>
            </View>
        );
    }

    return (
        <View className="flex-1 w-full max-w-[1500] mx-auto gap-3 p-3">
            <Card className="gap-2 p-3" style={{borderRadius: 12}}>
                <Typography className="text-base font-semibold">文件管理</Typography>
                <AgentSelector onSelect={() => load('/')} />
            </Card>

            <Card className="flex-1 gap-1 p-3" style={{borderRadius: 12}}>
                {/* 工具栏 */}
                <View className="flex flex-row items-center justify-between flex-wrap gap-2">
                    <View className="flex flex-row items-center gap-2 flex-1 min-w-0">
                        <AppButton size="sm" variant="outline" onPress={() => parent && load(parent)} isDisabled={!parent}>
                            <ArrowLeft size={14} />
                        </AppButton>
                        <Typography className="text-xs text-gray-600 truncate flex-1">{currentPath}</Typography>
                    </View>
                    <View className="flex flex-row gap-1">
                        <AppButton size="sm" variant="outline" onPress={handleMkdir}>
                            <Plus size={14} />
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
                            <View className="flex flex-row items-center justify-between py-2 border-b border-gray-100">
                                <View className="flex flex-row items-center gap-2 flex-1 min-w-0">
                                    {item.isDirectory
                                        ? <Folder size={18} color="#f59e0b" />
                                        : <File size={18} color="#9ca3af" />}
                                    <View className="flex-1 min-w-0">
                                        <Typography className="text-sm text-gray-800 truncate">{item.name}</Typography>
                                        <Typography className="text-[10px] text-gray-400">
                                            {item.isDirectory ? '目录' : fmtSize(item.size)} · {fmtTime(item.modified)}
                                        </Typography>
                                    </View>
                                </View>
                                <View className="flex flex-row gap-1">
                                    {!item.isDirectory && (
                                        <AppButton size="sm" variant="ghost" onPress={() => openEntry(item)}>
                                            <Download size={14} />
                                        </AppButton>
                                    )}
                                    <AppButton size="sm" variant="ghost" onPress={() => handleDelete(item)}>
                                        <Trash2 size={14} color="#ef4444" />
                                    </AppButton>
                                </View>
                            </View>
                        )}
                        ListEmptyComponent={
                            <View className="py-10 items-center">
                                <Typography className="text-xs text-gray-400">空目录</Typography>
                            </View>
                        }
                    />
                )}
            </Card>
        </View>
    );
}