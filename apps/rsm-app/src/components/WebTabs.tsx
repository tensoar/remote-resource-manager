import {View, Text, Pressable} from 'react-native';
import {usePathname, router} from 'expo-router';
import {Home, Folder, Settings} from 'lucide-react-native';
import AgentSelector from "@/components/AgentSelector";

const NAV_ITEMS = [
    {label: '概览', href: '/', icon: Home},
    {label: '文件', href: '/explore', icon: Folder},
    {label: '设置', href: '/setting', icon: Settings},
];

export default function WebTabs() {
    const pathname = usePathname();

    return (
        <View className="w-full max-w-[1500] mx-auto mt-2 max-h-full">
            <View
                className="w-full h-14 px-4 bg-white border border-gray-200 rounded-xl flex flex-row items-center gap-4">

                {/* 左侧 Logo + 应用名 */}
                <Pressable
                    className="flex flex-row items-center gap-2"
                    onPress={() => router.push('/')}
                >
                    <View className="w-6 h-6 rounded bg-blue-600 items-center justify-center">
                        <Text className="text-white font-bold text-xs">R</Text>
                    </View>
                    <Text className="text-sm font-semibold text-gray-900">RSM</Text>
                </Pressable>

                {/* 中间：服务器选择（整合进标题栏） */}
                <View className="flex-1 flex-row items-center">
                    <AgentSelector compact />
                </View>

                {/* 右侧导航菜单 */}
                <View className="flex flex-row items-center gap-1">
                    {NAV_ITEMS.map((item) => {
                        const active = pathname === item.href;
                        const Icon = item.icon;

                        const itemClasses = [
                            'flex flex-row items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer',
                            active
                                ? 'bg-primary-50 text-primary-600'
                                : 'text-gray-600 hover:bg-gray-100 focus:bg-gray-100 focus:outline-none hover:text-gray-900 focus:text-gray-900'
                        ].join(' ');

                        return (
                            <Pressable
                                key={item.href}
                                className={itemClasses}
                                onPress={() => router.push(item.href as any)}
                                // 内联样式兜底，确保激活态一定生效
                                style={active ? { backgroundColor: '#eff6ff'} : undefined}
                            >
                                <Icon size={14} color={active ? '#2563eb' : undefined} />
                                <Text style={active ? { color: '#2563eb' } : undefined}>
                                    {item.label}
                                </Text>
                            </Pressable>
                        );
                    })}
                </View>

            </View>
        </View>
    );
}
