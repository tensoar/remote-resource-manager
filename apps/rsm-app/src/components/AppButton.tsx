import React from "react";
import {Pressable} from "react-native";
import {Typography} from "heroui-native";
import {useSettings} from "@/hooks/useSettings";
import {useAppTheme} from "@/theme/useAppTheme";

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
    const {t} = useSettings();
    const {colors, isDark} = useAppTheme();
    const sizeClass = size === 'xs' ? 'px-2'
        : size === 'sm' ? 'px-3'
        : size === 'lg' ? 'px-5'
        : 'px-4';
    const sizeHeight = size === 'xs' ? 26 : size === 'sm' ? 30 : size === 'lg' ? 42 : 36;
    const baseClass = 'flex-row items-center justify-center rounded-lg';

    const onPrimary = isDark ? '#0b1220' : '#ffffff';
    const variantStyle = {
        primary: {backgroundColor: colors.primary, borderColor: colors.primary, color: onPrimary},
        soft: {backgroundColor: colors.primarySoft, borderColor: colors.primarySoft, color: colors.primary},
        outline: {backgroundColor: colors.card, borderColor: colors.borderStrong, color: colors.textSecondary},
        ghost: {backgroundColor: 'transparent', borderColor: 'transparent', color: colors.textSecondary},
        danger: {backgroundColor: colors.danger, borderColor: colors.danger, color: '#ffffff'},
        'danger-soft': {backgroundColor: colors.dangerSoft, borderColor: colors.dangerSoft, color: colors.danger},
    }[variant];

    const textSizeClass = size === 'xs' ? 'text-[11px]' : size === 'sm' ? 'text-xs' : 'text-sm';
    const content = typeof children === 'string'
        ? <Typography className={`${textSizeClass} font-medium`} style={{color: variantStyle.color}}>
            {t(children)}
        </Typography>
        : React.Children.map(children, child => {
            if (React.isValidElement<{color?: string}>(child) && child.props.color == null) {
                return React.cloneElement(child, {color: variantStyle.color});
            }
            return child;
        });

    return (
        <Pressable
            onPress={isDisabled ? undefined : onPress}
            className={`${baseClass} ${sizeClass} ${isDisabled ? 'opacity-40' : ''} ${className}`}
            style={({pressed}) => ({
                height: sizeHeight,
                borderWidth: variant === 'outline' ? 1 : 0,
                backgroundColor: variantStyle.backgroundColor,
                borderColor: variantStyle.borderColor,
                opacity: pressed && !isDisabled ? 0.75 : 1,
            })}
        >
            {content}
        </Pressable>
    );
}
