/**
 * 大文本分页的纯逻辑（无平台依赖）：
 * - UTF-8 分块解码，保证页边界不切断多字节字符；
 * - 计算每页的起止字节与文本。
 */

/** 超过该大小进入分页预览（单个 Text 节点超过这个量级在移动端会明显卡顿） */
export const LARGE_TEXT_PREVIEW_BYTES = 256 * 1024;
/** 超过该大小不再内嵌预览，直接提示下载 */
export const LARGE_TEXT_MAX_BYTES = 10 * 1024 * 1024;
/** 单页字节数（约 1300~1500 行） */
export const TEXT_PAGE_BYTES = 128 * 1024;
/** 多读几个字节，保证页尾的多字节字符能完整解码 */
export const PAGE_OVERLAP = 4;

export interface TextPage {
    start: number;
    end: number;
    total: number;
    text: string;
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64_LOOKUP: Record<string, number> = {};
for (let i = 0; i < B64.length; i++) B64_LOOKUP[B64[i]] = i;

/** 解码标准 Base64（网页/原生读本地文件分块时使用） */
export function decodeBase64Bytes(input: string): Uint8Array {
    const clean = (input || "").replace(/[^A-Za-z0-9+/=]/g, "");
    const out: number[] = [];
    let bits = 0;
    let value = 0;
    for (const ch of clean) {
        if (ch === "=") break;
        const index = B64_LOOKUP[ch];
        if (index === undefined) continue;
        value = (value << 6) | index;
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            out.push((value >> bits) & 0xff);
        }
    }
    return new Uint8Array(out);
}

/**
 * 解码一段 UTF-8 字节，遇到末尾不完整的多字节字符时停止。
 * @returns consumed 为实际消费的字节数，下一页从 start + consumed 继续。
 */
export function decodeUtf8Chunk(bytes: Uint8Array): {text: string; consumed: number} {
    let text = "";
    let i = 0;
    while (i < bytes.length) {
        const b = bytes[i];
        if (b < 0x80) {
            text += String.fromCharCode(b);
            i += 1;
            continue;
        }
        let need = 0;
        let codePoint = 0;
        if ((b & 0xe0) === 0xc0) {
            need = 1;
            codePoint = b & 0x1f;
        } else if ((b & 0xf0) === 0xe0) {
            need = 2;
            codePoint = b & 0x0f;
        } else if ((b & 0xf8) === 0xf0) {
            need = 3;
            codePoint = b & 0x07;
        } else {
            text += "\uFFFD";
            i += 1;
            continue;
        }
        if (i + need >= bytes.length) break; // 末尾字符不完整，留给下一页
        let valid = true;
        for (let j = 1; j <= need; j++) {
            const next = bytes[i + j];
            if ((next & 0xc0) !== 0x80) {
                valid = false;
                break;
            }
            codePoint = (codePoint << 6) | (next & 0x3f);
        }
        if (!valid) {
            text += "\uFFFD";
            i += 1;
            continue;
        }
        text += String.fromCodePoint(codePoint);
        i += need + 1;
    }
    return {text, consumed: i};
}

/** 将一段字节转换为分页结果（start 为这段字节在文件中的起始偏移） */
export function pageFromBytes(total: number, start: number, bytes: Uint8Array): TextPage {
    const decoded = decodeUtf8Chunk(bytes);
    if (decoded.consumed <= 0) {
        return {start, end: total, total, text: ""};
    }
    let text = decoded.text;
    // 文件头 BOM 去除
    if (start === 0 && text.charCodeAt(0) === 0xfeff) {
        text = text.slice(1);
    }
    return {
        start,
        end: Math.min(total, start + decoded.consumed),
        total,
        text,
    };
}
