import {View, Text, Pressable} from 'react-native';
import {usePathname, router} from 'expo-router';
import {Home, Folder, Settings} from 'lucide-react-native';
import AgentSelector from "@/components/AgentSelector";
import WindowSelect from "@/components/WindowSelect";
import {useMonitorWindow} from "@/hooks/useMonitorWindow";
import {useSettings} from "@/hooks/useSettings";
import {useAppTheme} from "@/theme/useAppTheme";

const NAV_ITEMS = [
    {label: '概览', href: '/', icon: Home},
    {label: '文件', href: '/explore', icon: Folder},
    {label: '设置', href: '/setting', icon: Settings},
];

export default function WebTabs() {
    const pathname = usePathname();
    const {option, customRange, chartsVisible, selectOption, applyRange} = useMonitorWindow();
    const {settings, t} = useSettings();
    const {colors} = useAppTheme();
    // 仅在概览页展示时间窗口；基础标签为纯静态信息，不需要窗口
    const showWindow = pathname === '/' && chartsVisible;

    return (
        // 提升整个菜单栏层级，避免下拉菜单被下方内容卡片遮挡
        <View className="w-full mx-auto mt-2 px-2 max-h-full" style={{position: 'relative', zIndex: 60, maxWidth: settings.layoutWidth}}>
            <View
                className="w-full h-14 px-4 border rounded-xl flex flex-row items-center gap-4"
                style={{backgroundColor: colors.card, borderColor: colors.borderStrong}}
            >

                {/* 左侧 Logo + 应用名 */}
                <Pressable
                    className="flex flex-row items-center gap-2"
                    onPress={() => router.navigate('/' as any)}
                >
                    <View className="w-6 h-6 rounded items-center justify-center" style={{backgroundColor: colors.primary}}>
                        <Text className="font-bold text-xs" style={{color: '#ffffff'}}>R</Text>
                    </View>
                    <Text className="text-sm font-semibold" style={{color: colors.text}}>RSM</Text>
                </Pressable>

                {/* 中间：服务器选择 + 时间窗口 */}
                <View className="flex-1 flex-row items-center gap-2">
                    <AgentSelector compact />
                    {showWindow && (
                        <WindowSelect
                            value={option}
                            range={customRange}
                            onChange={selectOption}
                            onApplyRange={applyRange}
                        />
                    )}
                </View>

                {/* 右侧导航菜单 */}
                <View style={{flexDirection: 'row', alignItems: 'center', gap: 2, backgroundColor: colors.elevated, borderRadius: 10, padding: 3}}>
                    {NAV_ITEMS.map((item) => {
                        const active = pathname === item.href;
                        const Icon = item.icon;

                        return (
                            <Pressable
                                key={item.href}

                                // Tab 切换必须使用 navigate，push 会向父级 Stack 叠加新的页面导致组件残留
                                onPress={() => router.navigate(item.href as any)}
                                // 内联样式兜底，确保激活态一定生效
                                style={({pressed}) => ({
                                    flexDirection: 'row', alignItems: 'center', gap: 6,
                                    height: 28, paddingHorizontal: 12, borderRadius: 7,
                                    backgroundColor: active ? colors.card : pressed ? colors.active : 'transparent',
                                    shadowColor: '#0f172a',
                                    shadowOpacity: active ? 0.06 : 0,
                                    shadowRadius: 3,
                                    shadowOffset: {width: 0, height: 1},
                                })}
                            >
                                <Icon size={14} color={active ? colors.primary : colors.textMuted} />
                                <Text style={{
                                    fontSize: 12,
                                    color: active ? colors.text : colors.textMuted,
                                    fontWeight: active ? '600' : '400',
                                }}>
                                    {t(item.label)}
                                </Text>
                            </Pressable>
                        );
                    })}
                </View>

            </View>
        </View>
    );
}
