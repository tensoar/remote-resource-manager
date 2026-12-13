import {JSX} from "react";
import {View} from "react-native";
import {Card, Typography} from "heroui-native";
import {useAgent} from "@/hooks/useAgent";
import {useSettings} from "@/hooks/useSettings";
import {useAppTheme} from "@/theme/useAppTheme";
import MonitorPanel from "@/components/MonitorPanel";

export default function HomeTab(): JSX.Element {
    const {selectedAgent} = useAgent();
    const {t} = useSettings();
    const {colors} = useAppTheme();

    // 注意：这里不要再套一层竖向 ScrollView。
    // MonitorPanel 内部已经是竖向 ScrollView，双层竖向嵌套会导致 Android 上
    // 内层滚动容器（如静态信息卡片）抢不到手势，滑动变成整页滚动。
    return (
        <View className="flex-1 w-full web-scroll-overlay" style={{backgroundColor: colors.background}}>
            {selectedAgent ? (
                <MonitorPanel key={selectedAgent.id} agentId={selectedAgent.id!} />
            ) : (
                <Card className="items-center gap-2 p-6" style={{borderRadius: 12, backgroundColor: colors.card, borderColor: colors.border}}>
                    <Typography className="text-sm" style={{color: colors.textMuted}}>{t('请先在「设置」中添加客户端，或选择一个客户端开始监控')}</Typography>
                </Card>
            )}
        </View>
    );
}
