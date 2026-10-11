import React from "react";
import {View} from "react-native";
import {Typography} from "heroui-native";

type ItemDisplayProps = {
    /** 左侧图标，可选 */
    icon?: React.ReactNode;
    /** 标签文本/自定义节点 */
    label: string | React.ReactNode;
    /** 内容文本/自定义节点 */
    value: string | React.ReactNode;
    /** 左侧 icon+label 区域的宽度类名，默认 w-1/4（占 1/4 宽度） */
    leftWidthClass?: string;
    key?: string;
};

export default function ItemDisplay(
    {
        key,
        icon,
        label,
        value,
        leftWidthClass = "w-1/5",
    }: ItemDisplayProps
) {
    return (
        <View
            key={key || ""}
            className="flex flex-row items-center gap-4 w-full"
        >
            {/* 左侧：icon + label 组合，宽度固定可控 */}
            <View
                className={`flex flex-row items-center gap-2 flex-shrink-0 ${leftWidthClass}`}
            >
                {icon && <View className="flex-shrink-0 w-5 size-4">{icon}</View>}
                <Typography className="text-xs font-medium text-gray-500 truncate ml-2">
                    {label}
                </Typography>
            </View>

            {/* 右侧：value 自动占满剩余宽度 */}
            <View className="flex-1 min-w-0 ">
                {typeof value === "string" ? (
                    <Typography className="text-sm text-gray-900 leading-relaxed">
                        {value}
                    </Typography>
                ) : (
                    value
                )}
            </View>
        </View>
    );
}
