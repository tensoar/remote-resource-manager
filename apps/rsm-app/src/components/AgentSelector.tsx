import React, {useEffect, useState} from "react";
import {Pressable, ScrollView, View} from "react-native";
import {Typography} from "heroui-native";
import {usePathname} from "expo-router";
import {ChevronDown, Server} from "lucide-react-native";
import {useAgent} from "@/hooks/useAgent";
import {IAgent} from "@rsm/shared-all";

interface Props {
    onSelect?: (agent: IAgent) => void;
    /** 紧凑模式：用于嵌入标题栏，尺寸更小、无边框 */
    compact?: boolean;
    /** 移动端标题栏模式：整行展示服务器名称 + 切换图标 */
    titleBar?: boolean;
}

/**
 * Agent 选择器：展示当前选中的 agent，点击展开列表切换。
 */
export default function AgentSelector({onSelect, compact = false, titleBar = false}: Props) {
    const {agents, selectedAgent, selectAgent} = useAgent();
    const [open, setOpen] = useState(false);
    const pathname = usePathname();

    // 切换页面时关闭下拉，避免选择列表悬浮残留到新页面
    useEffect(() => {
        setOpen(false);
    }, [pathname]);

    if (agents.length === 0) {
        return (
            <View className={compact ? 'px-2 py-1' : 'py-2 px-3 bg-gray-50 rounded-lg'}>
                <Typography className="text-[11px] text-gray-400">暂无客户端，请在「设置」中添加</Typography>
            </View>
        );
    }

    if (titleBar) {
        return (
            <View style={{position: 'relative', width: '100%'}}>
                <Pressable
                    onPress={() => setOpen(o => !o)}
                    className="flex-row items-center"
                    style={{width: '100%', gap: 10, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 14}}
                >
                    <View style={{width: 32, height: 32, borderRadius: 10, backgroundColor: 'rgba(59,130,246,0.12)', alignItems: 'center', justifyContent: 'center'}}>
                        <Server size={17} color="#2563eb" />
                    </View>
                    <View style={{flex: 1, minWidth: 0}}>
                        <Typography className="font-semibold text-gray-800" style={{fontSize: 14, lineHeight: 18}} numberOfLines={1}>
                            {selectedAgent ? selectedAgent.name : '选择客户端'}
                        </Typography>
                        {selectedAgent && (
                            <Typography className="text-gray-400" style={{fontSize: 10, lineHeight: 14}} numberOfLines={1}>
                                {selectedAgent.ip}:{selectedAgent.port}
                            </Typography>
                        )}
                    </View>
                    <ChevronDown size={16} color="#64748b" />
                </Pressable>
                {open && (
                    <View
                        className="bg-white border border-gray-200 rounded-lg overflow-hidden"
                        style={{position: 'absolute', top: '100%', left: 8, right: 8, marginTop: 4, zIndex: 80, elevation: 8, maxHeight: 280, shadowColor: '#000', shadowOpacity: 0.1, shadowRadius: 10, shadowOffset: {width: 0, height: 4}}}
                    >
                        <ScrollView showsVerticalScrollIndicator={false} nestedScrollEnabled>
                            {agents.map(a => (
                                <Pressable
                                    key={a.id}
                                    onPress={() => {
                                        selectAgent(a.id!);
                                        setOpen(false);
                                        onSelect?.(a);
                                    }}
                                    className="flex-row items-center gap-2 px-3 py-2.5"
                                >
                                    <View className={`w-1.5 h-1.5 rounded-full ${a.id === selectedAgent?.id ? 'bg-blue-500' : 'bg-gray-300'}`} />
                                    <Typography className="text-gray-800 flex-1" style={{fontSize: 13}} numberOfLines={1}>{a.name}</Typography>
                                    <Typography className="text-gray-400" style={{fontSize: 11}}>{a.ip}:{a.port}</Typography>
                                </Pressable>
                            ))}
                        </ScrollView>
                    </View>
                )}
            </View>
        );
    }

    return (
        <View className={compact ? 'flex-row items-center' : 'gap-1'} style={{position: 'relative'}}>
            <Pressable
                onPress={() => setOpen(o => !o)}
                className={`flex-row items-center gap-1.5 ${compact ? 'px-2 rounded-md bg-gray-100' : 'px-3 py-2 border border-gray-200 rounded-lg bg-white'}`}
                style={compact ? {height: 30} : undefined}
            >
                <Server size={compact ? 13 : 15} color="#6b7280" />
                <Typography className={`${compact ? 'text-[12px]' : 'text-[13px]'} font-medium text-gray-800`} numberOfLines={1}>
                    {selectedAgent ? selectedAgent.name : '选择客户端'}
                </Typography>
                {selectedAgent && !compact && (
                    <Typography className="text-[11px] text-gray-400">{selectedAgent.ip}:{selectedAgent.port}</Typography>
                )}
                <ChevronDown size={12} color="#9ca3af" />
            </Pressable>

            {open && (
                <View
                    className="bg-white border border-gray-200 rounded-lg overflow-hidden"
                    style={{position: 'absolute', top: '100%', left: 0, minWidth: 220, marginTop: 4, zIndex: 50, shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 8, shadowOffset: {width: 0, height: 2}}}
                >
                    {agents.map(a => (
                        <Pressable
                            key={a.id}
                            onPress={() => {
                                selectAgent(a.id!);
                                setOpen(false);
                                onSelect?.(a);
                            }}
                            className="flex-row items-center gap-2 px-3 py-2"
                        >
                            <View className={`w-1.5 h-1.5 rounded-full ${a.id === selectedAgent?.id ? 'bg-blue-500' : 'bg-gray-300'}`} />
                            <Typography className="text-[13px] text-gray-800 flex-1" numberOfLines={1}>{a.name}</Typography>
                            <Typography className="text-[11px] text-gray-400">{a.ip}:{a.port}</Typography>
                        </Pressable>
                    ))}
                </View>
            )}
        </View>
    );
}
