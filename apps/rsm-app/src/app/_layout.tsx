import type {JSX} from "react";
import {useEffect} from "react";
import {Stack, useRouter, useSegments} from "expo-router";
import {StatusBar} from "expo-status-bar";
import {HeroUINativeProvider} from "heroui-native";
import {GestureHandlerRootView} from "react-native-gesture-handler";
import {AgentProvider} from "@/hooks/useAgent";
import {MonitorWindowProvider} from "@/hooks/useMonitorWindow";
import {SettingsProvider} from "@/hooks/useSettings";
import {AuthProvider, useAuth} from "@/hooks/useAuth";
import {useAppTheme} from "@/theme/useAppTheme";

import "../global.css";

/** 未登录跳转登录页；已登录时离开登录页 */
function AuthGate(): null {
    const {loading, token} = useAuth();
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
    }, [loading, token, segments, router]);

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
                    <AgentProvider>
                        <SettingsProvider>
                            <MonitorWindowProvider>
                                <AuthGate/>
                                <Stack screenOptions={{headerShown: false}}>
                                    <Stack.Screen name="login"/>
                                    <Stack.Screen name="(tabs)"/>
                                </Stack>
                                <ThemedStatusBar />
                            </MonitorWindowProvider>
                        </SettingsProvider>
                    </AgentProvider>
                </AuthProvider>
            </HeroUINativeProvider>
        </GestureHandlerRootView>
    );
}
