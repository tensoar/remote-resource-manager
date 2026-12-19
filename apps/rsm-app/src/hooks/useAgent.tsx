import React, {createContext, useCallback, useContext, useEffect, useMemo, useRef, useState} from "react";
import {IAgent} from "@rsm/shared-all";
import {RestHub, ServerConfig} from "@/rest";
import {AppStorage} from "@/util/AppStorage";
import {useAuth} from "@/hooks/useAuth";
import {useSettings} from "@/hooks/useSettings";
import {pickAgentId, type AgentPickMode} from "@/hooks/agentSelection";

/**
 * 「上次选中的服务器」本地记录。
 * 按 manager 地址隔离：切换服务地址后不会沿用另一台 manager 的选择。
 */
const LAST_AGENT_KEY = "rsm.selectedAgent";

function storageKey(): string {
    return `${LAST_AGENT_KEY}:${ServerConfig.getBaseUrl()}`;
}

function readLastAgentId(): number | null {
    const raw = AppStorage.get(storageKey());
    if (!raw) return null;
    const id = Number(raw);
    return Number.isInteger(id) && id > 0 ? id : null;
}

function writeLastAgentId(id: number | null) {
    if (id == null) {
        AppStorage.remove(storageKey());
        return;
    }
    AppStorage.set(storageKey(), String(id));
}

/**
 * 选中策略：
 * - restore：刷新 / 重启应用，保持当前或上次的选择
 * - login：本次会话内刚登录，按「登录后默认服务器」设置决定
 */
type PickMode = AgentPickMode;

interface AgentContextValue {
    agents: IAgent[];
    selectedAgentId: number | null;
    selectedAgent: IAgent | null;
    loading: boolean;
    refresh: () => Promise<void>;
    selectAgent: (id: number) => void;
}

const AgentContext = createContext<AgentContextValue>({
    agents: [],
    selectedAgentId: null,
    selectedAgent: null,
    loading: false,
    refresh: async () => {},
    selectAgent: () => {},
});

export function AgentProvider({children}: {children: React.ReactNode}) {
    const {token} = useAuth();
    const {settings} = useSettings();
    const [agents, setAgents] = useState<IAgent[]>([]);
    // 启动即读回上次选择：刷新后不会先闪回列表第一个
    const [selectedAgentId, setSelectedAgentId] = useState<number | null>(() => readLastAgentId());
    const [loading, setLoading] = useState(false);

    /** 当前选中 id 的同步镜像，避免异步回调读到过期闭包 */
    const selectedRef = useRef<number | null>(selectedAgentId);
    /** 设置的同步镜像：登录时按最新设置决定默认服务器 */
    const settingsRef = useRef(settings);
    settingsRef.current = settings;
    /** 上一次的 token；undefined 表示首次挂载（刷新 / 重启） */
    const prevTokenRef = useRef<string | null | undefined>(undefined);

    const applySelection = useCallback((id: number | null) => {
        selectedRef.current = id;
        setSelectedAgentId(id);
        writeLastAgentId(id);
    }, []);

    const pick = useCallback((list: IAgent[], mode: PickMode, current: number | null): number | null => {
        const {defaultAgentMode, defaultAgentId} = settingsRef.current;
        return pickAgentId(list, mode, {
            current,
            stored: readLastAgentId(),
            defaultAgentMode,
            defaultAgentId,
        });
    }, []);

    const load = useCallback(async (mode: PickMode) => {
        setLoading(true);
        try {
            const res = await RestHub.getAgents();
            if (res.isOk() && res.data) {
                const list = res.data;
                setAgents(list);
                applySelection(pick(list, mode, selectedRef.current));
            }
        } finally {
            setLoading(false);
        }
    }, [applySelection, pick]);

    /** 手动刷新（如增删客户端后）：尽量保持当前选择 */
    const refresh = useCallback(async () => {
        await load('restore');
    }, [load]);

    useEffect(() => {
        const prev = prevTokenRef.current;
        prevTokenRef.current = token;
        if (!token) {
            setAgents([]);
            // 只清内存状态，保留本地记录：下次登录若选「上次选择」仍可恢复
            selectedRef.current = null;
            setSelectedAgentId(null);
            return;
        }
        // 首次挂载就有 token = 刷新 / 重启 → 保持选择；
        // 运行中 token 由空变有（或换账号）= 登录 → 按默认服务器设置
        load(prev === undefined ? 'restore' : 'login');
    }, [token, load]);

    const selectedAgent = useMemo(
        () => agents.find(a => a.id === selectedAgentId) ?? null,
        [agents, selectedAgentId],
    );

    const value: AgentContextValue = {
        agents,
        selectedAgentId,
        selectedAgent,
        loading,
        refresh,
        selectAgent: (id: number) => applySelection(id),
    };

    return <AgentContext.Provider value={value}>{children}</AgentContext.Provider>;
}

export function useAgent() {
    return useContext(AgentContext);
}
