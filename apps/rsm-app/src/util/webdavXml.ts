import type {IFileEntry} from "@rsm/shared-all";

/**
 * WebDAV PROPFIND（207 Multi-Status）响应解析。
 * 纯 TS 实现，不依赖 DOM/XML 库，Web、React Native 共用。
 */

/** 规范化别名路径：始终以 / 开头、合并重复斜杠、去掉末尾斜杠 */
export function normalizeDavPath(input: string): string {
    const trimmed = (input || "/").trim();
    const withLeading = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
    const collapsed = withLeading.replace(/\/+/g, "/");
    if (collapsed === "/") return "/";
    return collapsed.replace(/\/+$/, "");
}

function decodeXmlEntities(value: string): string {
    return value
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, "\"")
        .replace(/&apos;/g, "'")
        .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
        .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(parseInt(dec, 10)))
        .replace(/&amp;/g, "&");
}

/** 去掉 XML 命名空间前缀（<D:href> -> <href>），便于用简单正则解析 */
function stripNamespace(xml: string): string {
    return xml.replace(/(<\/?)[a-z0-9]+:/gi, "$1");
}

/** href（可能是绝对 URL / 带 /webdav 前缀）-> 别名路径 */
function hrefToPath(href: string): string {
    let value = decodeXmlEntities(href).trim();
    const absolute = /^[a-z][a-z0-9+.-]*:\/\/[^/]+(\/.*)?$/i.exec(value);
    if (absolute) value = absolute[1] || "/";
    value = value.split("?")[0].split("#")[0];
    try {
        value = decodeURIComponent(value);
    } catch {
        // 保留原始值
    }
    const marker = "/webdav/";
    const idx = value.indexOf(marker);
    if (value === "/webdav") value = "/";
    else if (idx >= 0) value = value.slice(idx + "/webdav".length);
    return normalizeDavPath(value);
}

const MONTHS: Record<string, number> = {
    jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
    jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
};

/** 解析 HTTP 日期（Hermes 对 RFC1123 支持不稳定，失败时手工解析） */
function parseHttpDate(value?: string): number {
    if (!value) return 0;
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) return parsed;
    const m = /(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})\s+(\d{2}):(\d{2}):(\d{2})/.exec(value);
    if (!m) return 0;
    const month = MONTHS[m[2].toLowerCase()];
    if (month === undefined) return 0;
    return Date.UTC(Number(m[3]), month, Number(m[1]), Number(m[4]), Number(m[5]), Number(m[6]));
}

/** 解析 PROPFIND 的 207 Multi-Status 响应，返回目录下的条目（不含自身） */
export function parseMultiStatus(xml: string, requestPath: string): IFileEntry[] {
    const clean = stripNamespace(xml);
    const blocks = clean.match(/<response[\s>][\s\S]*?<\/response>/gi) || [];
    const selfPath = normalizeDavPath(requestPath);
    const entries: IFileEntry[] = [];
    const seen = new Set<string>();

    for (const block of blocks) {
        const hrefMatch = /<href[^>]*>([\s\S]*?)<\/href>/i.exec(block);
        if (!hrefMatch) continue;
        const path = hrefToPath(hrefMatch[1]);
        if (!path || path === selfPath) continue;
        if (seen.has(path)) continue;
        seen.add(path);

        const isDirectory = /<resourcetype[^>]*>[\s\S]*?<collection[\s/>]/i.test(block);
        const lengthMatch = /<getcontentlength[^>]*>([\s\S]*?)<\/getcontentlength>/i.exec(block);
        const modifiedMatch = /<getlastmodified[^>]*>([\s\S]*?)<\/getlastmodified>/i.exec(block);
        const name = path.split("/").filter(Boolean).pop() || path;
        const size = lengthMatch ? Number(decodeXmlEntities(lengthMatch[1]).trim()) : 0;

        entries.push({
            name,
            path,
            isDirectory,
            size: Number.isFinite(size) ? size : 0,
            modified: parseHttpDate(modifiedMatch ? decodeXmlEntities(modifiedMatch[1]).trim() : undefined),
        });
    }

    entries.sort((a, b) => {
        if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
        return a.name.localeCompare(b.name);
    });
    return entries;
}
