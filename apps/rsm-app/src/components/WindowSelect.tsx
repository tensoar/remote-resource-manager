import React, {useState} from "react";
import {Pressable, TextInput, View} from "react-native";
import {Typography} from "heroui-native";
import {Calendar, ChevronDown} from "lucide-react-native";
import {DAY_MS, MAX_STORAGE_MS, TimeRange, WindowOption, WINDOW_OPTIONS} from "@/hooks/useMonitorHistory";

const RANGE_INPUT_STYLE = {
    height: 32,
    borderWidth: 1,
    borderColor: '#e5e7eb',
    borderRadius: 8,
    paddingHorizontal: 8,
    fontSize: 12,
    color: '#374151',
    backgroundColor: '#ffffff',
};

/** 时间戳 -> 输入框文本（YYYY-MM-DD HH:mm，本地时区） */
function toInputTime(ms: number): string {
    const d = new Date(ms);
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 时间戳 -> 紧凑展示（MM-DD HH:mm） */
function toShortTime(ms: number): string {
    const d = new Date(ms);
    const p = (n: number) => String(n).padStart(2, '0');
    return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 输入框文本 -> 时间戳，格式不合法返回 null */
function parseInputTime(text: string): number | null {
    const m = text.trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{1,2})$/);
    if (!m) return null;
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), 0, 0);
    return Number.isFinite(d.getTime()) ? d.getTime() : null;
}

/** 时间窗口下拉菜单：固定窗口 + 手动选定时间范围 */
export default function WindowSelect({value, range, onChange, onApplyRange}: {
    value: WindowOption;
    range: TimeRange | null;
    onChange: (opt: WindowOption) => void;
    onApplyRange: (range: TimeRange) => void;
}) {
    const [open, setOpen] = useState(false);
    const [customOpen, setCustomOpen] = useState(false);
    const [startText, setStartText] = useState('');
    const [endText, setEndText] = useState('');
    const [error, setError] = useState('');

    /** 展开自定义区间编辑，默认回填当前区间或最近 24 小时 */
    const openCustom = () => {
        const end = range?.end ?? Date.now();
        const start = range?.start ?? end - DAY_MS;
        setStartText(toInputTime(start));
        setEndText(toInputTime(end));
        setError('');
        setCustomOpen(true);
    };

    const closeAll = () => {
        setOpen(false);
        setCustomOpen(false);
    };

    /** 校验自定义区间：格式、先后顺序、跨度不超过存储时长（30 天） */
    const applyCustom = () => {
        const start = parseInputTime(startText);
        const end = parseInputTime(endText);
        const now = Date.now();
        if (start == null || end == null) {
            setError('请输入正确的时间，格式 YYYY-MM-DD HH:mm');
            return;
        }
        if (end <= start) {
            setError('结束时间必须晚于开始时间');
            return;
        }
        if (end - start > MAX_STORAGE_MS) {
            setError('查询范围不能超过 30 天（存储上限）');
            return;
        }
        if (start < now - MAX_STORAGE_MS) {
            setError('开始时间已超出 30 天存储范围');
            return;
        }
        if (end > now + 5 * 60 * 1000) {
            setError('结束时间不能晚于当前时间');
            return;
        }
        onApplyRange({start, end});
        closeAll();
    };

    const display = value.custom && range
        ? `${toShortTime(range.start)} ~ ${toShortTime(range.end)}`
        : value.label;

    return (
        <View style={{position: 'relative', zIndex: open ? 40 : 1}}>
            <Pressable
                onPress={() => {
                    setOpen(o => !o);
                    setCustomOpen(false);
                }}
                className="flex flex-row items-center gap-1.5 rounded-lg px-3 border border-gray-200"
                style={{height: 30, backgroundColor: '#ffffff'}}
            >
                <Calendar size={12} color="#64748b" />
                <Typography className="text-[12px] text-gray-600">{display}</Typography>
                <ChevronDown size={12} color="#94a3b8" />
            </Pressable>

            {open && (
                <View
                    style={{
                        position: 'absolute', top: 34, left: 0,
                        width: customOpen ? 292 : 132,
                        backgroundColor: '#ffffff', borderRadius: 10, borderWidth: 1, borderColor: '#eef0f3',
                        padding: 6, shadowColor: '#000', shadowOpacity: 0.1, shadowRadius: 10,
                        shadowOffset: {width: 0, height: 4}, elevation: 6,
                    }}
                >
                    {!customOpen && WINDOW_OPTIONS.map(opt => {
                        const active = opt.custom ? value.custom && !!range : !value.custom && opt.ms === value.ms;
                        return (
                            <Pressable
                                key={opt.label}
                                onPress={() => {
                                    if (opt.custom) {
                                        openCustom();
                                        return;
                                    }
                                    onChange(opt);
                                    closeAll();
                                }}
                                className="rounded-md px-2.5"
                                style={{height: 30, justifyContent: 'center', backgroundColor: active ? '#eff6ff' : 'transparent'}}
                            >
                                <Typography className={`text-[12px] ${active ? 'text-blue-600 font-semibold' : 'text-gray-600'}`}>
                                    {opt.label}
                                </Typography>
                            </Pressable>
                        );
                    })}

                    {customOpen && (
                        <View style={{gap: 6, padding: 2}}>
                            <Typography className="text-[11px] text-gray-400">开始时间（YYYY-MM-DD HH:mm）</Typography>
                            <TextInput
                                value={startText}
                                onChangeText={setStartText}
                                placeholder="2026-12-01 00:00"
                                placeholderTextColor="#c0c4cc"
                                style={RANGE_INPUT_STYLE}
                            />
                            <Typography className="text-[11px] text-gray-400">结束时间（YYYY-MM-DD HH:mm）</Typography>
                            <TextInput
                                value={endText}
                                onChangeText={setEndText}
                                placeholder="2026-12-02 00:00"
                                placeholderTextColor="#c0c4cc"
                                style={RANGE_INPUT_STYLE}
                            />
                            {error ? <Typography className="text-[11px] text-red-500">{error}</Typography> : null}
                            <View className="flex flex-row justify-end gap-2" style={{marginTop: 2}}>
                                <Pressable
                                    onPress={closeAll}
                                    className="rounded-md px-3"
                                    style={{height: 28, justifyContent: 'center', backgroundColor: '#f2f3f5'}}
                                >
                                    <Typography className="text-[12px] text-gray-500">取消</Typography>
                                </Pressable>
                                <Pressable
                                    onPress={applyCustom}
                                    className="rounded-md px-3"
                                    style={{height: 28, justifyContent: 'center', backgroundColor: '#3b82f6'}}
                                >
                                    <Typography className="text-[12px] font-medium text-white">确定</Typography>
                                </Pressable>
                            </View>
                        </View>
                    )}
                </View>
            )}
        </View>
    );
}
