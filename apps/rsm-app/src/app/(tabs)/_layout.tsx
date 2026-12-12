import {Ionicons} from "@expo/vector-icons";
import {Tabs, useSegments} from "expo-router";
import {JSX, useEffect} from "react";
import {useWindowDimensions, View} from "react-native";
import {useCSSVariable} from "uniwind";
import WebTabs from "@/components/WebTabs";
import AgentSelector from "@/components/AgentSelector";
import {useSettings} from "@/hooks/useSettings";
import useWebStyle from "@/hooks/useWebStyle";
import {Folder, Home, Settings} from "lucide-react-native";
import {MessageHub, MessagePayload} from "@/util";
import {StatusBar} from "react-native";

export default function TabsLayout(): JSX.Element {
    const { width } = useWindowDimensions();
    const useWeb = useWebStyle();
    const compact = width < 900;
    const {settings} = useSettings();
    const themeBackground = useCSSVariable('--color-background');
    const segments = useSegments();

    // 服务器选择栏只在「概览」「文件」页展示；设置页与服务器无关，隐藏以减少干扰
    const inSettingPage = segments.includes('setting' as never);
    const showAgentBar = !useWeb && compact && !inSettingPage;

    useEffect(() => {
        const messageHandler = (payload: MessagePayload) => {
            if (payload.type === 'notification') {
                alert(payload.message);
            }
        }
        MessageHub.on(messageHandler);
        return () => {
            MessageHub.remove(messageHandler);
        }
    }, [])

    return (
        <View className="flex-1 bg-background overflow-auto">
            {useWeb && <WebTabs />}
            {/* 原生小屏：沉浸式标题栏服务器切换卡片（仅概览/文件页） */}
            {showAgentBar && (
                <View className="px-2 pt-2" style={{zIndex: 20}}>
                    <View
                        style={{
                            borderRadius: 14,
                            // 注意：这里不能加 overflow:'hidden'。
                            // AgentSelector 的下拉列表是绝对定位在卡片下沿之外的，
                            // 一旦裁剪就完全不可见，表现为「点击没反应」。
                            // 圆角由卡片背景 + 内部 Pressable 的 borderRadius 共同保证。
                            backgroundColor: 'rgba(255,255,255,1)',
                            borderWidth: 0,
                            borderColor: 'rgba(226,232,240,0.9)',
                            shadowColor: '#0f172a', shadowOpacity: 0.06, shadowRadius: 10, shadowOffset: {width: 0, height: 3},
                            elevation: 3,
                            marginTop: (StatusBar.currentHeight || 10) - 10
                        }}
                    >
                        <AgentSelector titleBar />
                    </View>
                </View>
            )}
            <View className="flex-1 w-full mx-auto pt-2 pr-2 pl-2" style={{maxWidth: settings.layoutWidth}}>
                <Tabs
                    screenOptions={{
                        headerShown: false,
                        // Web 端未激活的 Tab 会以 zIndex -1 保留在场景下方，
                        // 场景背景必须不透明，否则切页时上一页内容会透出造成残留
                        sceneStyle: {backgroundColor: (themeBackground as string) || '#f5f5f5'},
                        tabBarPosition: useWeb ? "top" : "bottom",
                        tabBarStyle: {
                            display: useWeb ? 'none' : 'flex'
                        }
                    }}
                >
                    <Tabs.Screen
                        name="index"
                        options={{
                            title: "概览",
                            tabBarIconStyle: {
                                marginTop: -3
                            },
                            tabBarIcon: ({color}) => <Home size={20} color={color}/>,
                        }}
                    />
                    <Tabs.Screen
                        name="explore"
                        options={{
                            title: "文件",
                            tabBarIconStyle: {
                                marginTop: -3
                            },
                            tabBarIcon: ({color}) => <Folder size={20} color={color}/>,
                        }}
                    />
                    <Tabs.Screen
                        name="setting"
                        options={{
                            title: "设置",
                            tabBarIconStyle: {
                                marginTop: -3
                            },
                            tabBarIcon: ({color}) => <Settings size={20} color={color}/>,
                        }}
                    />
                </Tabs>
            </View>
        </View>
    );
}
