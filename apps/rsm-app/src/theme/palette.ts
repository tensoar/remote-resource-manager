/** 主题模式：浅色 / 深色 / 跟随系统 */
export type ThemeMode = 'light' | 'dark' | 'system';

/**
 * 界面语义色板。
 * 组件中的中性色统一从这里读取，切换主题时整树重新渲染。
 * 状态色（蓝/绿/橙/红）在深色下适当提亮，保证对比度。
 */
export interface AppPalette {
    isDark: boolean;
    /** 页面底色 */
    background: string;
    /** 卡片 / 弹层底色 */
    card: string;
    /** 次级背景：表头、浅灰区块 */
    cardAlt: string;
    /** 输入框、次级按钮、hover 背景 */
    elevated: string;
    /** 按下/选中背景 */
    active: string;
    /** 边框 */
    border: string;
    /** 更强的输入框边框 */
    borderStrong: string;
    /** 分割线 */
    divider: string;
    /** 主文本 */
    text: string;
    /** 次级文本 */
    textSecondary: string;
    /** 弱化说明文本 */
    textMuted: string;
    /** 占位/禁用文本 */
    textFaint: string;
    /** 主题蓝 */
    primary: string;
    /** 蓝色浅底 */
    primarySoft: string;
    /** 蓝色更浅的底（图标容器等） */
    primarySoftAlt: string;
    success: string;
    successSoft: string;
    warning: string;
    warningSoft: string;
    danger: string;
    dangerSoft: string;
    /** 代码块 / 深色 tooltip 背景 */
    codeBackground: string;
    /** 代码块文本 */
    codeText: string;
    /** 遮罩 */
    backdrop: string;
    /** 图表网格线 */
    chartGrid: string;
    /** 图表坐标文本 */
    chartAxis: string;
}

export const lightPalette: AppPalette = {
    isDark: false,
    background: '#f6f7f9',
    card: '#ffffff',
    cardAlt: '#f8fafc',
    elevated: '#f3f5f8',
    active: '#eef2f7',
    border: '#eef1f5',
    borderStrong: '#e2e8f0',
    divider: '#eef1f5',
    text: '#1f2937',
    textSecondary: '#475569',
    textMuted: '#64748b',
    textFaint: '#94a3b8',
    primary: '#2563eb',
    primarySoft: '#e0ebff',
    primarySoftAlt: '#eff6ff',
    success: '#16a34a',
    successSoft: '#dcfce7',
    warning: '#d97706',
    warningSoft: '#fef3c7',
    danger: '#dc2626',
    dangerSoft: '#fee2e2',
    codeBackground: '#0f172a',
    codeText: '#e2e8f0',
    backdrop: 'rgba(15,23,42,0.35)',
    chartGrid: '#eef1f5',
    chartAxis: '#94a3b8',
};

export const darkPalette: AppPalette = {
    isDark: true,
    background: '#101318',
    card: '#1a1f27',
    cardAlt: '#20262f',
    elevated: '#262d38',
    active: '#2c3542',
    border: '#2a323d',
    borderStrong: '#3a4452',
    divider: '#262e38',
    text: '#e6ebf2',
    textSecondary: '#b7c2d0',
    textMuted: '#93a1b3',
    textFaint: '#748296',
    primary: '#60a5fa',
    primarySoft: '#1e3a5f',
    primarySoftAlt: '#1b2f47',
    success: '#4ade80',
    successSoft: '#173a26',
    warning: '#fbbf24',
    warningSoft: '#3d2f12',
    danger: '#f87171',
    dangerSoft: '#3f1f24',
    codeBackground: '#0b0e13',
    codeText: '#dbe4f0',
    backdrop: 'rgba(0,0,0,0.55)',
    chartGrid: '#2a323d',
    chartAxis: '#748296',
};
