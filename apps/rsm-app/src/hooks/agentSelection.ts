import type {IAgent} from "@rsm/shared-all";
import type {DefaultAgentMode} from "@/hooks/useSettings";

/**
 * 服务器选中策略（纯函数，便于单测）：
 * - restore：刷新 / 重启应用，保持当前选择，其次是本地记录的上次选择
 * - login：本次会话内刚登录，按「登录后默认服务器」设置决定
 */
export type AgentPickMode = 'restore' | 'login';

export interface AgentPickOptions {
    /** 内存中的当前选择 */
    current: number | null;
    /** 本地记录的上次选择 */
    stored: number | null;
    /** 设置：登录后默认服务器策略 */
    defaultAgentMode: DefaultAgentMode;
    /** 设置：指定的服务器 id */
    defaultAgentId: number | null;
}

export function pickAgentId(list: IAgent[], mode: AgentPickMode, opts: AgentPickOptions): number | null {
    if (list.length === 0) return null;
    const has = (id: number | null | undefined): id is number =>
        id != null && list.some(a => a.id === id);
    const first = list[0].id ?? null;

    // 刷新 / 重启：优先保持当前选择，其次是本地记录
    if (mode === 'restore') {
        if (has(opts.current)) return opts.current;
        if (has(opts.stored)) return opts.stored;
    }

    // 登录：按设置里的默认策略；指定项不存在时回退列表第一个
    if (opts.defaultAgentMode === 'last' && has(opts.stored)) return opts.stored;
    if (opts.defaultAgentMode === 'fixed' && has(opts.defaultAgentId)) return opts.defaultAgentId;
    return first;
}
