import React from "react";
import {Pressable} from "react-native";
import {Typography} from "heroui-native";

type ButtonVariant = 'primary' | 'soft' | 'outline' | 'ghost' | 'danger' | 'danger-soft';
type ButtonSize = 'xs' | 'sm' | 'md' | 'lg';

interface AppButtonProps {
    variant?: ButtonVariant;
    size?: ButtonSize;
    onPress?: () => void;
    isDisabled?: boolean;
    className?: string;
    children?: React.ReactNode;
}

/**
 * 自绘按钮组件，替代 heroui-native 的 Button。
 * 原因：heroui-native Button 的 outline/ghost 等变体在 web 端会调用
 * colorKit.setAlpha 解析 color-mix() CSS 字符串导致报错，
 * 自绘可完全规避该问题，且样式更可控。
 */
export default function AppButton({
    variant = 'primary',
    size = 'md',
    onPress,
    isDisabled = false,
    className = '',
    children,
}: AppButtonProps) {
    const sizeClass = size === 'xs' ? 'px-2'
        : size === 'sm' ? 'px-3'
        : size === 'lg' ? 'px-5'
        : 'px-4';
    const sizeHeight = size === 'xs' ? 26 : size === 'sm' ? 30 : size === 'lg' ? 42 : 36;
    const baseClass = 'flex-row items-center justify-center rounded-lg';

    const variantClass = {
        primary: 'bg-blue-500',
        soft: 'bg-blue-50',
        outline: 'border border-gray-300 bg-white',
        ghost: 'bg-transparent',
        danger: 'bg-red-500',
        'danger-soft': 'bg-red-50',
    }[variant];

    const textColorClass = {
        primary: 'text-white',
        soft: 'text-blue-600',
        outline: 'text-gray-700',
        ghost: 'text-gray-600',
        danger: 'text-white',
        'danger-soft': 'text-red-600',
    }[variant];

    const textSizeClass = size === 'xs' ? 'text-[11px]' : size === 'sm' ? 'text-xs' : 'text-sm';

    return (
        <Pressable
            onPress={isDisabled ? undefined : onPress}
            className={`${baseClass} ${sizeClass} ${variantClass} ${isDisabled ? 'opacity-40' : ''} ${className}`}
            style={({pressed}) => ({
                height: sizeHeight,
                opacity: pressed && !isDisabled ? 0.75 : 1,
            })}
        >
            {typeof children === 'string' ? (
                <Typography className={`${textSizeClass} font-medium ${textColorClass}`}>
                    {children}
                </Typography>
            ) : (
                children
            )}
        </Pressable>
    );
}
