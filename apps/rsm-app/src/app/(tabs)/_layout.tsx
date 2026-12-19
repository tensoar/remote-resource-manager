import {Tabs, useRouter, useSegments} from "expo-router";
import {JSX} from "react";
import {useWindowDimensions, View} from "react-native";
import {Typography} from "heroui-native";
import WebTabs from "@/components/WebTabs";
import AgentSelector from "@/components/AgentSelector";
import AppButton from "@/components/AppButton";
import {ToastHost} from "@/components/ToastHost";
import {useAuth} from "@/hooks/useAuth";
import {useSettings} from "@/hooks/useSettings";
import {useAppTheme} from "@/theme/useAppTheme";
import useWebStyle from "@/hooks/useWebStyle";
import {Folder, Home, Settings} from "lucide-react-native";
import {StatusBar} from "react-native";

export default function TabsLayout(): JSX.Element {
    const { width } = useWindowDimensions();
    const useWeb = useWebStyle();
    const compact = width < 900;
    const {settings, t} = useSettings();
    const {colors} = useAppTheme();
    const segments = useSegments();
    const router = useRouter();
    const {token, loading} = useAuth();

    // 服务器选择栏只在「概览」「文件」页展示；设置页与服务器无关，隐藏以减少干扰
    const inSettingPage = segments.includes('setting' as never);
    const showAgentBar = !useWeb && compact && !inSettingPage;

    // 登录态无效时绝不渲染主界面。
    // 兜底场景：AuthGate 的跳转因为任何原因没生效时，若这里仍渲染 tabs，
    // 用户会看到空白界面且「退出登录」因 token 已为空而无响应，彻底卡死。
    if (!loading && !token) {
        return (
            <View
                className="flex-1 items-center justify-center px-6"
                style={{backgroundColor: colors.background}}
            >
                <Typography style={{fontSize: 14, lineHeight: 20, color: colors.text, marginBottom: 12}}>
                    {t('登录状态已失效，请重新登录')}
                </Typography>
                <AppButton size="sm" variant="soft" onPress={() => router.replace('/login' as any)}>
                    {t('返回登录')}
                </AppButton>
            </View>
        );
    }

    return (
        <View className="flex-1 overflow-auto" style={{backgroundColor: colors.background}}>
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
                            backgroundColor: colors.card,
                            borderWidth: 0,
                            borderColor: colors.borderStrong,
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
                        sceneStyle: {backgroundColor: colors.background},
                        tabBarPosition: useWeb ? "top" : "bottom",
                        tabBarActiveTintColor: colors.primary,
                        tabBarInactiveTintColor: colors.textMuted,
                        tabBarStyle: {
                            display: useWeb ? 'none' : 'flex',
                            backgroundColor: colors.card,
                            borderTopColor: colors.border,
                        }
                    }}
                >
                    <Tabs.Screen
                        name="index"
                        options={{
                            title: t('概览'),
                            tabBarIconStyle: {
                                marginTop: -3
                            },
                            tabBarIcon: ({color}) => <Home size={20} color={color}/>,
                        }}
                    />
                    <Tabs.Screen
                        name="explore"
                        options={{
                            title: t('文件'),
                            tabBarIconStyle: {
                                marginTop: -3
                            },
                            tabBarIcon: ({color}) => <Folder size={20} color={color}/>,
                        }}
                    />
                    <Tabs.Screen
                        name="setting"
                        options={{
                            title: t('设置'),
                            tabBarIconStyle: {
                                marginTop: -3
                            },
                            tabBarIcon: ({color}) => <Settings size={20} color={color}/>,
                        }}
                    />
                </Tabs>
            </View>
            {/* 全局轻提示：统一风格的浮层，替代系统 alert */}
            <ToastHost />
        </View>
    );
}
