/**
 * 国际化基础：
 * - 中文直接以原文作为 key（默认语言，无需维护 zh 词典）；
 * - 英文文案维护在 en.ts；
 * - 模板使用 {name} 占位符，例如 t('更新于 {time}', {time});
 * - 非组件环境（AxiosWrapper / WebdavClient）使用 translateRuntime。
 */

export type Language = 'zh' | 'en';

export const DEFAULT_LANGUAGE: Language = 'zh';

/** 英文文案；缺失时回退中文原文，避免界面出现裸 key */
import {enMessages} from "./en";
export {enMessages};

let runtimeLanguage: Language = DEFAULT_LANGUAGE;

export function setRuntimeLanguage(lang: Language) {
    runtimeLanguage = lang;
}

export function normalizeLanguage(value: unknown): Language {
    return value === 'en' ? 'en' : 'zh';
}

function interpolate(template: string, params?: Record<string, string | number>): string {
    if (!params) return template;
    return template.replace(/\{([A-Za-z0-9_]+)\}/g, (whole, name: string) => {
        const value = params[name];
        return value === undefined || value === null ? whole : String(value);
    });
}

export function translate(
    lang: Language,
    key: string,
    params?: Record<string, string | number>,
): string {
    let template = lang === 'en' ? (enMessages[key] ?? key) : key;
    // 兼容「启动容器失败：原因」这类服务端拼接了动态后缀的消息
    if (lang === 'en' && !(key in enMessages)) {
        const colon = key.indexOf('：');
        if (colon > 0) {
            const prefix = key.slice(0, colon + 1);
            if (enMessages[prefix]) template = enMessages[prefix] + key.slice(colon + 1);
        }
    }
    return interpolate(template, params);
}

/** 供非 React 环境使用：读取最近一次设置的语言 */
export function translateRuntime(key: string, params?: Record<string, string | number>): string {
    return translate(runtimeLanguage, key, params);
}

/**
 * 全局翻译函数。
 * 语言切换后 SettingsProvider 会触发整棵设置消费树重渲染；
 * 页面根组件均直接消费 settings，因此模块级调用也会随切换更新。
 */
export const T = translateRuntime;

/**
 * 监控系列名是 manager 下发的中文内部标识，图表展示时才翻译。
 * 这里同时处理「核心0 / 磁盘 / 网卡 接收」等动态系列；内部匹配逻辑严禁调用。
 */
export function translateSeriesName(
    lang: Language,
    name: string,
    t: (key: string, params?: Record<string, string | number>) => string,
): string {
    if (lang !== 'en') return name;
    const exact = enMessages[name];
    if (exact) return exact;

    let m = /^核心(\d+)$/.exec(name);
    if (m) return `Core ${m[1]}`;
    m = /^磁盘 (.+)$/.exec(name);
    if (m) return t('磁盘 {mount}', {mount: m[1]});
    m = /^(.+) 读取$/.exec(name);
    if (m) return t('{device} 读取', {device: m[1]});
    m = /^(.+) 写入$/.exec(name);
    if (m) return t('{device} 写入', {device: m[1]});
    m = /^(.+) 接收$/.exec(name);
    if (m) return t('{iface} 接收', {iface: m[1]});
    m = /^(.+) 发送$/.exec(name);
    if (m) return t('{iface} 发送', {iface: m[1]});
    return name;
}
