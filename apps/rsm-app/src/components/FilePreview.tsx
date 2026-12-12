import React from "react";
import {View} from "react-native";
import {Typography} from "heroui-native";

/** 移动端占位：非文本/图片文件请使用系统应用打开 */
export default function FilePreview({name}: {url: string; name: string}) {
    return (
        <View style={{padding: 16, alignItems: 'center'}}>
            <Typography className="text-gray-500" style={{fontSize: 12, lineHeight: 18}}>
                {name} 暂不支持内嵌预览，请使用系统应用打开
            </Typography>
        </View>
    );
}
