/**
 * 服务地址工具：manager / agent / app 共用。
 * 不依赖 URL 全局对象，兼容 React Native 运行时。
 */

/** 拼接 http(s) 基础地址 */
export function buildHttpBaseUrl(host: string, port: number, useHttps = false): string {
    return `${useHttps ? 'https' : 'http'}://${host}:${port}`;
}

/**
 * 规范化 manager 基础地址：
 * - 允许省略协议（默认 http）
 * - 支持域名 / IPv4 / IPv6 字面量，可带端口
 * - 支持路径前缀（反向代理场景），并去掉末尾斜杠
 * - 仅允许 http / https，非法输入返回 null
 */
export function normalizeBaseUrl(input: string): string | null {
    let raw = (input || '').trim();
    if (!raw) return null;
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
        raw = `http://${raw}`;
    }
    const match = /^(https?):\/\/([^/?#\s]+)(\/[^?#\s]*)?$/i.exec(raw);
    if (!match) return null;
    const scheme = match[1].toLowerCase();
    const host = match[2];
    // 主机部分：域名 / IPv4 / [IPv6]，可选端口
    if (!/^([a-z0-9.-]+|\[[0-9a-f:]+\])(:\d{1,5})?$/i.test(host)) return null;
    const path = (match[3] || '').replace(/\/+$/, '');
    return `${scheme}://${host}${path}`;
}
