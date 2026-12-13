import {Platform} from "react-native";
import * as FS from "expo-file-system/legacy";
import {WebdavClient} from "./WebdavClient";
import {
    LARGE_TEXT_MAX_BYTES,
    LARGE_TEXT_PREVIEW_BYTES,
    PAGE_OVERLAP,
    TEXT_PAGE_BYTES,
    decodeBase64Bytes,
    pageFromBytes,
    type TextPage,
} from "@/util/textPaging";
import {translateRuntime as T} from "@/i18n";

export {LARGE_TEXT_MAX_BYTES, LARGE_TEXT_PREVIEW_BYTES, TEXT_PAGE_BYTES};
export type {TextPage};

/**
 * 大文本分页读取。
 * - Web：下载 Blob 后按字节切片读取，避免一次性渲染整个文件；
 * - 原生：下载到缓存后按 position/length 分块读取。
 * 分页边界按 UTF-8 字符对齐，页与页之间不丢字、不乱码。
 */

export interface TextPageResult {
    ok: boolean;
    page?: TextPage;
    msg?: string;
}

export interface TextPager {
    total: number;
    load(start: number): Promise<TextPageResult>;
}

async function ensureCachedFile(agentId: number, path: string, size: number): Promise<string | null> {
    try {
        if (!FS.cacheDirectory) return null;
        const safeName = path.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-80);
        const dest = `${FS.cacheDirectory}text-${agentId}-${safeName}-${size}`;
        const info = await FS.getInfoAsync(dest);
        if (info.exists && (info as any).size === size) return dest;
        const downloaded = await FS.downloadAsync(WebdavClient.downloadUrl(agentId, path), dest);
        return downloaded.uri;
    } catch {
        return null;
    }
}

/** 创建分页读取器。失败（网络/权限等）返回 null。 */
export async function createTextPager(agentId: number, path: string, size: number): Promise<TextPager | null> {
    if (Platform.OS === "web") {
        const blob = await WebdavClient.fetchBlob(agentId, path);
        if (!blob) return null;
        const total = blob.size || size;
        return {
            total,
            async load(start: number) {
                try {
                    const end = Math.min(total, start + TEXT_PAGE_BYTES + PAGE_OVERLAP);
                    const buffer = await blob.slice(start, end).arrayBuffer();
                    return {ok: true, page: pageFromBytes(total, start, new Uint8Array(buffer))};
                } catch (e: any) {
                    return {ok: false, msg: e?.message || T("读取失败")};
                }
            },
        };
    }

    const uri = await ensureCachedFile(agentId, path, size);
    if (!uri) return null;
    const total = size;
    return {
        total,
        async load(start: number) {
            try {
                const end = Math.min(total, start + TEXT_PAGE_BYTES + PAGE_OVERLAP);
                const length = Math.max(0, end - start);
                if (length <= 0) {
                    return {ok: true, page: {start, end: total, total, text: ""}};
                }
                const base64 = await FS.readAsStringAsync(uri, {
                    encoding: FS.EncodingType.Base64,
                    position: start,
                    length,
                });
                return {ok: true, page: pageFromBytes(total, start, decodeBase64Bytes(base64))};
            } catch (e: any) {
                return {ok: false, msg: e?.message || T("读取失败")};
            }
        },
    };
}
