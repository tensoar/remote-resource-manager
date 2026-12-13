import {useColorScheme} from "react-native";
import {useSettings} from "@/hooks/useSettings";
import {darkPalette, lightPalette, type ThemeMode} from "@/theme/palette";

export type {AppPalette, ThemeMode} from "@/theme/palette";

/** 当前生效的语义色板与主题信息 */
export function useAppTheme() {
    const {settings} = useSettings();
    const systemScheme = useColorScheme();
    const mode: ThemeMode = settings.theme ?? 'light';
    const isDark = mode === 'dark' || (mode === 'system' && systemScheme === 'dark');
    return {
        mode,
        isDark,
        colors: isDark ? darkPalette : lightPalette,
    };
}
