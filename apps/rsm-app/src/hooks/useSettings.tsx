import React, {createContext, useContext, useEffect, useState} from "react";
import {Platform} from "react-native";
import {WINDOW_OPTIONS} from "@/hooks/useMonitorHistory";

export type OverviewColumns = 'double' | 'single';

export interface AppSettings {
    /** 主题布局最大宽度（px） */
    layoutWidth: number;
    /** 默认时间窗口（毫秒） */
    defaultWindowMs: number;
    /** 概览卡片布局：双列 / 单列 */
    overviewColumns: OverviewColumns;
}

export const LAYOUT_WIDTH_MIN = 1000;
export const LAYOUT_WIDTH_MAX = 2500;
const STORAGE_KEY = "rsm-app-settings";

const DEFAULT_SETTINGS: AppSettings = {
    layoutWidth: 1500,
    defaultWindowMs: WINDOW_OPTIONS[0].ms,
    overviewColumns: 'double',
};

interface SettingsContextValue {
    settings: AppSettings;
    setLayoutWidth: (v: number) => void;
    setDefaultWindowMs: (v: number) => void;
    setOverviewColumns: (v: OverviewColumns) => void;
}

const SettingsContext = createContext<SettingsContextValue>({
    settings: DEFAULT_SETTINGS,
    setLayoutWidth: () => {},
    setDefaultWindowMs: () => {},
    setOverviewColumns: () => {},
});

function loadSettings(): AppSettings {
    if (Platform.OS !== 'web') return DEFAULT_SETTINGS;
    try {
        const raw = (globalThis as any).localStorage?.getItem(STORAGE_KEY);
        if (!raw) return DEFAULT_SETTINGS;
        const parsed = JSON.parse(raw);
        return {
            layoutWidth: Number(parsed?.layoutWidth) || DEFAULT_SETTINGS.layoutWidth,
            defaultWindowMs: Number(parsed?.defaultWindowMs) || DEFAULT_SETTINGS.defaultWindowMs,
            overviewColumns: parsed?.overviewColumns === 'single' ? 'single' : 'double',
        };
    } catch {
        return DEFAULT_SETTINGS;
    }
}

export function SettingsProvider({children}: {children: React.ReactNode}) {
    const [settings, setSettings] = useState<AppSettings>(loadSettings);

    useEffect(() => {
        if (Platform.OS !== 'web') return;
        try {
            (globalThis as any).localStorage?.setItem(STORAGE_KEY, JSON.stringify(settings));
        } catch {
            // 忽略持久化失败
        }
    }, [settings]);

    const value: SettingsContextValue = {
        settings,
        setLayoutWidth: (v: number) => setSettings(s => ({...s, layoutWidth: Math.min(LAYOUT_WIDTH_MAX, Math.max(LAYOUT_WIDTH_MIN, Math.round(v)))})),
        setDefaultWindowMs: (v: number) => setSettings(s => ({...s, defaultWindowMs: v})),
        setOverviewColumns: (v: OverviewColumns) => setSettings(s => ({...s, overviewColumns: v})),
    };

    return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useSettings() {
    return useContext(SettingsContext);
}
