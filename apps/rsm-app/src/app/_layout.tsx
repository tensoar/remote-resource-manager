import type {JSX} from "react";
import {useEffect, useRef, useState} from "react";
import {Platform} from "react-native";
import {Stack, usePathname, useRouter, useSegments} from "expo-router";
import {StatusBar} from "expo-status-bar";
import {HeroUINativeProvider} from "heroui-native";
import {GestureHandlerRootView} from "react-native-gesture-handler";
import {AgentProvider} from "@/hooks/useAgent";
import {MonitorWindowProvider} from "@/hooks/useMonitorWindow";
import {SettingsProvider} from "@/hooks/useSettings";
import {AuthProvider, useAuth} from "@/hooks/useAuth";
import {AppStorage} from "@/util/AppStorage";
import {useAppTheme} from "@/theme/useAppTheme";

import "../global.css";

/** 未登录跳转登录页；已登录时离开登录页 */
function AuthGate(): null {
    const {loading, token, authEpoch} = useAuth();
    const segments = useSegments();
    const router = useRouter();

    useEffect(() => {
        if (loading) return;
        const inLogin = String(segments[0] || '') === 'login';
        if (!token && !inLogin) {
            router.replace('/login' as any);
        } else if (token && inLogin) {
            router.replace('/(tabs)');
        }
        // authEpoch 参与依赖：token 已是 null 时再点「退出登录」，
        // setToken 不会触发重渲染，必须靠它保证跳转判定重新执行
    }, [loading, token, authEpoch, segments, router]);

    return null;
}

/** 可记忆的页面（与 WebTabs 的导航项一致） */
const TAB_ROUTES = ['/', '/explore', '/setting'];
const LAST_ROUTE_KEY = "rsm.lastRoute";

/**
 * 页面记忆（仅 Web）：浏览器刷新时若落回首页，则恢复到刷新前所在的页面。
 * URL 本身已保留时不做任何跳转，避免覆盖用户显式访问的地址。
 */
function RouteMemory(): null {
    const pathname = usePathname();
    const router = useRouter();
    const {token, loading} = useAuth();
    const [decided, setDecided] = useState(false);
    /** 已发起恢复但跳转尚未生效：期间不记录，防止把首页写回本地 */
    const pendingRef = useRef<string | null>(null);

    useEffect(() => {
        if (Platform.OS !== 'web') {
            setDecided(true);
            return;
        }
        if (decided || loading) return;
        setDecided(true);
        // 未登录（登录页）不恢复，登录后按默认进入首页
        if (!token || pathname !== '/') return;
        const saved = AppStorage.get(LAST_ROUTE_KEY);
        if (saved && saved !== '/' && TAB_ROUTES.includes(saved)) {
            pendingRef.current = saved;
            router.replace(saved as any);
        }
    }, [decided, loading, token, pathname, router]);

    useEffect(() => {
        if (!decided || Platform.OS !== 'web' || !token) return;
        if (pendingRef.current) {
            if (pathname !== pendingRef.current) return;
            pendingRef.current = null;
        }
        if (!TAB_ROUTES.includes(pathname)) return;
        AppStorage.set(LAST_ROUTE_KEY, pathname);
    }, [decided, pathname, token]);

    return null;
}

/** 状态栏图标随主题切换，避免深色背景上仍为深色图标 */
function ThemedStatusBar() {
    const {isDark} = useAppTheme();
    return <StatusBar style={isDark ? "light" : "dark"} />;
}

export default function RootLayout(): JSX.Element {
    return (
        <GestureHandlerRootView style={{flex: 1}}>
            <HeroUINativeProvider>
                <AuthProvider>
                    {/* SettingsProvider 必须在 AgentProvider 之上：登录后默认服务器取自设置 */}
                    <SettingsProvider>
                        <AgentProvider>
                            <MonitorWindowProvider>
                                <AuthGate/>
                                <RouteMemory/>
                                <Stack screenOptions={{headerShown: false}}>
                                    <Stack.Screen name="login"/>
                                    <Stack.Screen name="(tabs)"/>
                                </Stack>
                                <ThemedStatusBar />
                            </MonitorWindowProvider>
                        </AgentProvider>
                    </SettingsProvider>
                </AuthProvider>
            </HeroUINativeProvider>
        </GestureHandlerRootView>
    );
}
