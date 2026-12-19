import React, {createContext, useContext, useEffect, useState} from "react";
import {Uniwind} from "uniwind";
import {WINDOW_OPTIONS} from "@/hooks/useMonitorHistory";
import {AppStorage} from "@/util/AppStorage";
import {
    DEFAULT_LANGUAGE, normalizeLanguage, setRuntimeLanguage, translate, type Language,
} from "@/i18n";
import {type ThemeMode} from "@/theme/palette";

export type OverviewColumns = 'double' | 'single';

/**
 * 登录后默认选中的服务器策略：
 * - first：列表第一个（与旧行为一致）
 * - last：上次选择的服务器
 * - fixed：设置里指定的服务器
 */
export type DefaultAgentMode = 'first' | 'last' | 'fixed';

export interface AppSettings {
    /** 主题布局最大宽度（px） */
    layoutWidth: number;
    /** 默认时间窗口（毫秒） */
    defaultWindowMs: number;
    /** 概览卡片布局：双列 / 单列 */
    overviewColumns: OverviewColumns;
    /** 界面语言，默认简体中文 */
    language: Language;
    /** 主题模式，默认浅色 */
    theme: ThemeMode;
    /** 登录后默认选中的服务器策略 */
    defaultAgentMode: DefaultAgentMode;
    /** defaultAgentMode 为 fixed 时指定的服务器 id */
    defaultAgentId: number | null;
}

export const LAYOUT_WIDTH_MIN = 1000;
export const LAYOUT_WIDTH_MAX = 2500;
const STORAGE_KEY = "rsm-app-settings";

const DEFAULT_SETTINGS: AppSettings = {
    layoutWidth: 1500,
    defaultWindowMs: WINDOW_OPTIONS[0].ms,
    overviewColumns: 'double',
    language: DEFAULT_LANGUAGE,
    theme: 'light',
    defaultAgentMode: 'first',
    defaultAgentId: null,
};

interface SettingsContextValue {
    settings: AppSettings;
    setLayoutWidth: (v: number) => void;
    setDefaultWindowMs: (v: number) => void;
    setOverviewColumns: (v: OverviewColumns) => void;
    setLanguage: (v: Language) => void;
    setTheme: (v: ThemeMode) => void;
    setDefaultAgentMode: (v: DefaultAgentMode) => void;
    setDefaultAgentId: (v: number | null) => void;
    /** 翻译函数：随当前语言变化，组件中使用 t('中文原文') */
    t: (key: string, params?: Record<string, string | number>) => string;
}

const SettingsContext = createContext<SettingsContextValue>({
    settings: DEFAULT_SETTINGS,
    setLayoutWidth: () => {},
    setDefaultWindowMs: () => {},
    setOverviewColumns: () => {},
    setLanguage: () => {},
    setTheme: () => {},
    setDefaultAgentMode: () => {},
    setDefaultAgentId: () => {},
    t: key => key,
});

function normalizeTheme(value: unknown): ThemeMode {
    return value === 'dark' || value === 'system' ? value : 'light';
}

function normalizeDefaultAgentMode(value: unknown): DefaultAgentMode {
    return value === 'last' || value === 'fixed' ? value : 'first';
}

function normalizeAgentId(value: unknown): number | null {
    const id = Number(value);
    return Number.isInteger(id) && id > 0 ? id : null;
}

function loadSettings(): AppSettings {
    // AppStorage 同时支持 Web localStorage 与原生本地文件
    const raw = AppStorage.get(STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    try {
        const parsed = JSON.parse(raw);
        return {
            layoutWidth: Number(parsed?.layoutWidth) || DEFAULT_SETTINGS.layoutWidth,
            defaultWindowMs: Number(parsed?.defaultWindowMs) || DEFAULT_SETTINGS.defaultWindowMs,
            overviewColumns: parsed?.overviewColumns === 'single' ? 'single' : 'double',
            language: normalizeLanguage(parsed?.language),
            theme: normalizeTheme(parsed?.theme),
            defaultAgentMode: normalizeDefaultAgentMode(parsed?.defaultAgentMode),
            defaultAgentId: normalizeAgentId(parsed?.defaultAgentId),
        };
    } catch {
        return DEFAULT_SETTINGS;
    }
}

// 模块加载时同步一次非组件环境语言，避免 Axios 等模块读到旧值
const initialSettings = loadSettings();
setRuntimeLanguage(initialSettings.language);

export function SettingsProvider({children}: {children: React.ReactNode}) {
    const [settings, setSettings] = useState<AppSettings>(initialSettings);
    const {language, theme} = settings;

    useEffect(() => {
        AppStorage.set(STORAGE_KEY, JSON.stringify(settings));
    }, [settings]);

    useEffect(() => {
        setRuntimeLanguage(language);
    }, [language]);

    // 同步 uniwind（heroui-native 的 bg-background 等类名依赖该主题）
    useEffect(() => {
        try {
            Uniwind.setTheme(theme === 'system' ? 'system' : theme);
        } catch {
            // 主题未注册时忽略；自定义语义色板仍然生效
        }
    }, [theme]);

    const value: SettingsContextValue = {
        settings,
        setLayoutWidth: (v: number) => setSettings(s => ({...s, layoutWidth: Math.min(LAYOUT_WIDTH_MAX, Math.max(LAYOUT_WIDTH_MIN, Math.round(v)))})),
        setDefaultWindowMs: (v: number) => setSettings(s => ({...s, defaultWindowMs: v})),
        setOverviewColumns: (v: OverviewColumns) => setSettings(s => ({...s, overviewColumns: v})),
        setLanguage: (v: Language) => setSettings(s => ({...s, language: v})),
        setTheme: (v: ThemeMode) => setSettings(s => ({...s, theme: v})),
        setDefaultAgentMode: (v: DefaultAgentMode) => setSettings(s => ({...s, defaultAgentMode: v})),
        setDefaultAgentId: (v: number | null) => setSettings(s => ({...s, defaultAgentId: normalizeAgentId(v)})),
        t: (key, params) => translate(language, key, params),
    };

    return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useSettings() {
    return useContext(SettingsContext);
}

/** 仅需要 t 与语言的组件使用 */
export function useI18n() {
    const {t, settings} = useSettings();
    return {t, lang: settings.language};
}
