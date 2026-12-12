import {JSX} from "react";
import {View} from "react-native";
import {Card, Typography} from "heroui-native";
import {useAgent} from "@/hooks/useAgent";
import MonitorPanel from "@/components/MonitorPanel";

export default function HomeTab(): JSX.Element {
    const {selectedAgent} = useAgent();

    // 注意：这里不要再套一层竖向 ScrollView。
    // MonitorPanel 内部已经是竖向 ScrollView，双层竖向嵌套会导致 Android 上
    // 内层滚动容器（如静态信息卡片）抢不到手势，滑动变成整页滚动。
    return (
        <View className="flex-1 w-full web-scroll-overlay">
            {selectedAgent ? (
                <MonitorPanel key={selectedAgent.id} agentId={selectedAgent.id!} />
            ) : (
                <Card className="items-center gap-2 p-6" style={{borderRadius: 12}}>
                    <Typography className="text-sm text-gray-400">请先在「设置」中添加客户端，或选择一个客户端开始监控</Typography>
                </Card>
            )}
        </View>
    );
}
