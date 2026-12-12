import React, {useEffect, useRef, useState} from "react";
import {Animated, Platform, Pressable, View} from "react-native";
import {Typography} from "heroui-native";
import {CircleAlert, Info, TriangleAlert, X} from "lucide-react-native";
import {MessageHub, type MessagePayload} from "@/util";

type ToastLevel = 'info' | 'warning' | 'error';

interface ToastItem {
    id: number;
    level: ToastLevel;
    message: string;
    durationSec: number;
}

const LEVEL_STYLE: Record<ToastLevel, { color: string; icon: typeof Info }> = {
    info: {color: '#2563eb', icon: Info},
    warning: {color: '#d97706', icon: TriangleAlert},
    error: {color: '#dc2626', icon: CircleAlert},
};

/**
 * 全局轻提示（统一风格的浮层卡片，替代系统 alert）。
 * 订阅 MessageHub 的通知消息，顶部居中展示、自动消失，可手动关闭。
 */
export function ToastHost() {
    const [items, setItems] = useState<ToastItem[]>([]);

    useEffect(() => {
        let seq = 0;
        const handler = (payload: MessagePayload) => {
            if (payload.type !== 'notification') return;
            const item: ToastItem = {
                id: Date.now() + (seq++),
                level: payload.level,
                message: payload.message,
                durationSec: payload.durationSec ?? 3,
            };
            // 最多同时展示 3 条，超出丢弃最早的
            setItems(prev => [...prev.slice(-2), item]);
        };
        MessageHub.on(handler);
        return () => MessageHub.remove(handler);
    }, []);

    const remove = (id: number) => setItems(prev => prev.filter(i => i.id !== id));

    if (items.length === 0) return null;
    return (
        <View
            pointerEvents="box-none"
            style={{
                // 底部居中：避开状态栏/刘海，原生端留出底部 TabBar 高度
                position: 'absolute', bottom: Platform.OS === 'web' ? 24 : 96, left: 0, right: 0,
                alignItems: 'center', zIndex: 9999, gap: 8, paddingHorizontal: 16,
            }}
        >
            {items.map(item => <ToastCard key={item.id} item={item} onClose={() => remove(item.id)} />)}
        </View>
    );
}

function ToastCard({item, onClose}: {item: ToastItem; onClose: () => void}) {
    const opacity = useRef(new Animated.Value(0)).current;
    const translateY = useRef(new Animated.Value(10)).current;
    // 关闭回调放进 ref，避免父组件每次渲染都重置定时器
    const onCloseRef = useRef(onClose);
    onCloseRef.current = onClose;
    const {color, icon: Icon} = LEVEL_STYLE[item.level] ?? LEVEL_STYLE.info;

    useEffect(() => {
        // RNW 不支持 native driver，Web 上关闭避免告警
        const useNative = Platform.OS !== 'web';
        Animated.parallel([
            Animated.timing(opacity, {toValue: 1, duration: 160, useNativeDriver: useNative}),
            Animated.timing(translateY, {toValue: 0, duration: 160, useNativeDriver: useNative}),
        ]).start();
        const timer = setTimeout(() => {
            Animated.timing(opacity, {toValue: 0, duration: 180, useNativeDriver: useNative})
                .start(({finished}) => {
                    if (finished) onCloseRef.current();
                });
        }, Math.max(1, item.durationSec) * 1000);
        return () => clearTimeout(timer);
    }, [item.id, item.durationSec, opacity, translateY]);

    return (
        <Animated.View
            style={{
                opacity, transform: [{translateY}],
                width: '100%', maxWidth: 480,
                flexDirection: 'row', alignItems: 'center', gap: 8,
                paddingVertical: 10, paddingHorizontal: 12,
                backgroundColor: '#ffffff', borderRadius: 10,
                borderWidth: 1, borderColor: '#eef0f3',
                shadowColor: '#0f172a', shadowOpacity: 0.12, shadowRadius: 12, shadowOffset: {width: 0, height: 4},
                elevation: 6,
            }}
        >
            <Icon size={16} color={color} />
            <Typography className="text-gray-700" style={{fontSize: 12, lineHeight: 18, flex: 1}}>{item.message}</Typography>
            <Pressable onPress={onClose} hitSlop={8} style={{padding: 2}}>
                <X size={14} color="#94a3b8" />
            </Pressable>
        </Animated.View>
    );
}
