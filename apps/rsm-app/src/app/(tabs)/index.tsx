import {JSX} from "react";
import {View, ScrollView} from "react-native";
import {Card, Typography} from "heroui-native";
import {useAgent} from "@/hooks/useAgent";
import AgentSelector from "@/components/AgentSelector";
import MonitorPanel from "@/components/MonitorPanel";
import useWebStyle from "@/hooks/useWebStyle";

export default function HomeTab(): JSX.Element {
    const {selectedAgent} = useAgent();
    const useWeb = useWebStyle();

    return (
        <ScrollView
            className="flex-1 w-full web-scroll-overlay"
            contentContainerClassName="max-w-[1500] w-full mx-auto gap-3 pb-10"
            showsVerticalScrollIndicator={false}
        >
            {/* Web 端服务器选择已整合进顶部标题栏；移动端在此处显示紧凑选择器 */}
            {!useWeb && (
                <View className="flex flex-row items-center justify-between mt-2">
                    <AgentSelector compact />
                </View>
            )}

            {selectedAgent ? (
                <MonitorPanel key={selectedAgent.id} agentId={selectedAgent.id!} />
            ) : (
                <Card className="items-center gap-2 p-6" style={{borderRadius: 12}}>
                    <Typography className="text-sm text-gray-400">请先在「设置」中添加客户端，或选择一个客户端开始监控</Typography>
                </Card>
            )}
        </ScrollView>
    );
}
