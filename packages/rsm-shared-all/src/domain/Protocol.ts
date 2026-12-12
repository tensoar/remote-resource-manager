/**
 * agent 与 manager 之间的通信协议常量，两端共用，避免请求头名称不一致。
 */
export const AgentHeaders = {
    /** agent 认证令牌 */
    token: 'x-agent-token',
    /** manager 对令牌的 RSA 签名（响应头） */
    signature: 'x-agent-signature',
    /** 一次注册过程（握手 + 注册）的会话标识 */
    registerSession: 'x-agent-register-session',
} as const;

export type AgentHeaderName = typeof AgentHeaders[keyof typeof AgentHeaders];
