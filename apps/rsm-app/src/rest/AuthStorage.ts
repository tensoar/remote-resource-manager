import {AppStorage} from "@/util/AppStorage";

const STORAGE_KEY = "rsm.auth.token";

/** base64 解码：优先用运行时自带的 atob，缺失时退回 Buffer */
function decodeBase64(b64: string): string {
    const g = globalThis as any;
    if (typeof g.atob === 'function') return g.atob(b64);
    if (g.Buffer) return g.Buffer.from(b64, 'base64').toString('utf8');
    throw new Error('no base64 decoder available');
}

/**
 * 读取 JWT payload 里的 exp（秒）。
 * 只做解码、不验签——用途仅是「本地判断是否已过期」，真正的鉴权仍在服务端。
 * 不是 JWT、解析失败或没有 exp 时返回 null，表示「无法本地判定」，交由服务端校验。
 */
function decodeJwtExp(token: string): number | null {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    try {
        const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
        const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
        const payload = JSON.parse(decodeBase64(padded));
        return typeof payload?.exp === 'number' ? payload.exp : null;
    } catch {
        return null;
    }
}

/** 本地判定 token 是否已过期；无法判定时按「未过期」处理 */
function isExpired(token: string): boolean {
    const exp = decodeJwtExp(token);
    if (exp === null) return false;
    return exp * 1000 <= Date.now();
}

/**
 * JWT 持久化：Web 使用 localStorage，原生使用本地文件。
 *
 * getToken 会在本地剔除已过期的 token：manager 签发的 JWT 带 exp，
 * 过期后若仍带着它启动，界面会先按「已登录」渲染 tabs、等接口 401 才回退，
 * 期间出现空白且「退出登录」因 token 已是空值而无响应。
 * 这里提前判定为未登录，应用启动即可直接进入登录页。
 */
export const AuthStorage = {
    getToken(): string | null {
        const token = AppStorage.get(STORAGE_KEY);
        if (!token) return null;
        if (isExpired(token)) {
            // 顺手清掉，避免下次启动重复解析
            AppStorage.remove(STORAGE_KEY);
            return null;
        }
        return token;
    },

    setToken(token: string) {
        AppStorage.set(STORAGE_KEY, token);
    },

    clear() {
        AppStorage.remove(STORAGE_KEY);
    },
};
