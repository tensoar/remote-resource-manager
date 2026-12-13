import {translateRuntime as T} from "@/i18n";

/**
 * 登录密码传输加密（纯 TS，Web / React Native 通用）。
 *
 * manager 每次登录前签发 RSA 公钥 + 一次性 nonce，
 * 客户端用公钥（PKCS#1 v1.5）加密 `nonce + "\n" + 密码` 后提交，
 * 避免密码明文出现在请求体中；nonce 一次性使用，密文无法重放。
 */

export interface LoginChallenge {
    /** RSA 模数（base64url） */
    n: string;
    /** RSA 公钥指数（base64url） */
    e: string;
    /** 一次性随机串 */
    nonce: string;
    expiresInSec?: number;
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64_LOOKUP: Record<string, number> = {};
for (let i = 0; i < B64.length; i++) B64_LOOKUP[B64[i]] = i;

function decodeBase64Url(input: string): Uint8Array {
    const clean = (input || "").replace(/=+$/, "").replace(/-/g, "+").replace(/_/g, "/");
    const out: number[] = [];
    let bits = 0;
    let value = 0;
    for (const ch of clean) {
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

function encodeBase64(bytes: Uint8Array): string {
    let result = "";
    const len = bytes.length;
    for (let i = 0; i < len; i += 3) {
        const b0 = bytes[i];
        const b1 = i + 1 < len ? bytes[i + 1] : 0;
        const b2 = i + 2 < len ? bytes[i + 2] : 0;
        const triple = (b0 << 16) | (b1 << 8) | b2;
        result += B64[(triple >> 18) & 63];
        result += B64[(triple >> 12) & 63];
        result += i + 1 < len ? B64[(triple >> 6) & 63] : "=";
        result += i + 2 < len ? B64[triple & 63] : "=";
    }
    return result;
}

function utf8Bytes(text: string): Uint8Array {
    const g: any = globalThis;
    if (typeof g.TextEncoder !== "undefined") {
        return new g.TextEncoder().encode(text);
    }
    // 兼容没有 TextEncoder 的运行时
    const encoded = encodeURIComponent(text);
    const out: number[] = [];
    for (let i = 0; i < encoded.length; i++) {
        if (encoded[i] === "%") {
            out.push(parseInt(encoded.slice(i + 1, i + 3), 16));
            i += 2;
        } else {
            out.push(encoded.charCodeAt(i));
        }
    }
    return new Uint8Array(out);
}

/** 非零随机字节（PKCS#1 v1.5 填充要求） */
function randomNonZeroBytes(length: number): Uint8Array {
    const out = new Uint8Array(length);
    const cryptoObj = (globalThis as any).crypto;
    if (cryptoObj?.getRandomValues) {
        cryptoObj.getRandomValues(out);
    } else {
        for (let i = 0; i < length; i++) {
            out[i] = Math.floor(Math.random() * 255) + 1;
        }
    }
    for (let i = 0; i < length; i++) {
        if (out[i] === 0) out[i] = 1;
    }
    return out;
}

function bytesToBigInt(bytes: Uint8Array): bigint {
    let value = 0n;
    for (const byte of bytes) {
        value = (value << 8n) | BigInt(byte);
    }
    return value;
}

function bigIntToBytes(value: bigint, length: number): Uint8Array {
    const out = new Uint8Array(length);
    for (let i = length - 1; i >= 0; i--) {
        out[i] = Number(value & 0xffn);
        value >>= 8n;
    }
    return out;
}

function modPow(base: bigint, exponent: bigint, modulus: bigint): bigint {
    let result = 1n;
    let b = base % modulus;
    let e = exponent;
    while (e > 0n) {
        if (e & 1n) result = (result * b) % modulus;
        b = (b * b) % modulus;
        e >>= 1n;
    }
    return result;
}

/** 使用登录挑战中的 RSA 公钥加密密码，返回 base64 密文 */
export function encryptLoginSecret(challenge: LoginChallenge, secret: string): string {
    if (!challenge?.n || !challenge?.e || !challenge?.nonce) {
        throw new Error(T("登录密钥无效"));
    }
    const modulusBytes = decodeBase64Url(challenge.n);
    const modulus = bytesToBigInt(modulusBytes);
    const exponent = bytesToBigInt(decodeBase64Url(challenge.e));
    const keyLength = modulusBytes.length;

    const message = utf8Bytes(`${challenge.nonce}\n${secret}`);
    const paddingLength = keyLength - message.length - 3;
    if (paddingLength < 8) {
        throw new Error(T("登录密钥无效"));
    }

    // EM = 0x00 || 0x02 || PS || 0x00 || M
    const encoded = new Uint8Array(keyLength);
    encoded[0] = 0x00;
    encoded[1] = 0x02;
    encoded.set(randomNonZeroBytes(paddingLength), 2);
    encoded[2 + paddingLength] = 0x00;
    encoded.set(message, 3 + paddingLength);

    const cipher = modPow(bytesToBigInt(encoded), exponent, modulus);
    return encodeBase64(bigIntToBytes(cipher, keyLength));
}
