import {View} from "react-native";
import {Typography} from "heroui-native";
import {useSettings} from "@/hooks/useSettings";
import {useAppTheme} from "@/theme/useAppTheme";

/** 移动端占位：非文本/图片文件请使用系统应用打开 */
export default function FilePreview({name}: {url: string; name: string}) {
    const {t} = useSettings();
    const {colors} = useAppTheme();
    return (
        <View style={{padding: 16, alignItems: 'center'}}>
            <Typography style={{color: colors.textMuted, fontSize: 12, lineHeight: 18}}>
                {t('{name} 暂不支持内嵌预览，请使用系统应用打开', {name})}
            </Typography>
        </View>
    );
}
