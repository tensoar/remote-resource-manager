import type {JSX} from "react";
import {Stack} from "expo-router";
import {StatusBar} from "expo-status-bar";
import {HeroUINativeProvider} from "heroui-native";
import {GestureHandlerRootView} from "react-native-gesture-handler";
import {AgentProvider} from "@/hooks/useAgent";

import "../global.css";

export default function RootLayout(): JSX.Element {
    return (
        <GestureHandlerRootView style={{flex: 1}}>
            <HeroUINativeProvider>
                <AgentProvider>
                    <Stack screenOptions={{headerShown: false}}>
                        <Stack.Screen name="(tabs)"/>
                    </Stack>
                    <StatusBar style="auto"/>
                </AgentProvider>
            </HeroUINativeProvider>
        </GestureHandlerRootView>
    );
}
