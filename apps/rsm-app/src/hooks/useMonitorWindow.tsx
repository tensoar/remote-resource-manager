import React, {createContext, useContext, useEffect, useMemo, useState} from "react";
import {TimeRange, WindowOption, WINDOW_OPTIONS} from "@/hooks/useMonitorHistory";
import {useSettings} from "@/hooks/useSettings";

interface MonitorWindowContextValue {
    /** 当前窗口选项（固定窗口或自定义） */
    option: WindowOption;
    /** 自定义查询区间，未选择时为 null */
    customRange: TimeRange | null;
    /** 当前标签是否展示曲线；基础标签为纯静态信息，菜单栏据此隐藏窗口选择 */
    chartsVisible: boolean;
    selectOption: (opt: WindowOption) => void;
    applyRange: (range: TimeRange) => void;
    setChartsVisible: (visible: boolean) => void;
}

const MonitorWindowContext = createContext<MonitorWindowContextValue>({
    option: WINDOW_OPTIONS[0],
    customRange: null,
    chartsVisible: true,
    selectOption: () => {},
    applyRange: () => {},
    setChartsVisible: () => {},
});

/** 时间窗口选择状态：菜单栏（全局）与监控面板共用 */
export function MonitorWindowProvider({children}: {children: React.ReactNode}) {
    const {settings, t} = useSettings();
    const findDefault = () => WINDOW_OPTIONS.find(o => !o.custom && o.ms === settings.defaultWindowMs) ?? WINDOW_OPTIONS[0];
    const [option, setOption] = useState<WindowOption>(findDefault);
    const [customRange, setCustomRange] = useState<TimeRange | null>(null);
    const [chartsVisible, setChartsVisible] = useState(true);

    // 设置中修改默认时间窗口后立即生效
    useEffect(() => {
        const opt = WINDOW_OPTIONS.find(o => !o.custom && o.ms === settings.defaultWindowMs);
        if (opt) setOption(opt);
    }, [settings.defaultWindowMs]);

    const value = useMemo<MonitorWindowContextValue>(() => ({
        option: {...option, label: t(option.label)},
        customRange,
        chartsVisible,
        selectOption: (opt: WindowOption) => {
            setOption(opt);
            if (!opt.custom) setCustomRange(null);
        },
        applyRange: (range: TimeRange) => {
            setCustomRange(range);
            setOption(WINDOW_OPTIONS[WINDOW_OPTIONS.length - 1]);
        },
        setChartsVisible,
    }), [option, customRange, chartsVisible, t]);

    return <MonitorWindowContext.Provider value={value}>{children}</MonitorWindowContext.Provider>;
}

export function useMonitorWindow() {
    return useContext(MonitorWindowContext);
}
