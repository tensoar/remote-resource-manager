import {Ionicons} from "@expo/vector-icons";
import {Tabs} from "expo-router";
import {JSX, useEffect} from "react";
import {useWindowDimensions, View} from "react-native";
import WebTabs from "@/components/WebTabs";
import useWebStyle from "@/hooks/useWebStyle";
import {Folder, Home, Settings} from "lucide-react-native";
import {MessageHub, MessagePayload} from "@/util";

export default function TabsLayout(): JSX.Element {
    const { width } = useWindowDimensions();
    const useWeb = useWebStyle();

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
    })

    return (
        <View className="flex-1 bg-background overflow-auto">
            {useWeb && <WebTabs />}
            <View className="flex-1 w-full mx-auto pt-2 pr-2 pl-2">
                <Tabs
                    screenOptions={{
                        headerShown: false,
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
