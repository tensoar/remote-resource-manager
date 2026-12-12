import React, {createContext, useContext, useEffect, useMemo, useState} from "react";
import {IAgent} from "@rsm/shared-all";
import {RestHub} from "@/rest";
import {useAuth} from "@/hooks/useAuth";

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
    const [agents, setAgents] = useState<IAgent[]>([]);
    const [selectedAgentId, setSelectedAgentId] = useState<number | null>(null);
    const [loading, setLoading] = useState(false);

    const refresh = async () => {
        setLoading(true);
        try {
            const res = await RestHub.getAgents();
            if (res.isOk() && res.data) {
                setAgents(res.data);
                // 保持选中，若无选中则默认第一个
                setSelectedAgentId(prev => {
                    if (prev && res.data!.some(a => a.id === prev)) return prev;
                    return res.data!.length > 0 ? res.data![0].id! : null;
                });
            }
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        if (!token) {
            setAgents([]);
            setSelectedAgentId(null);
            return;
        }
        refresh();
    }, [token]);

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
        selectAgent: (id: number) => setSelectedAgentId(id),
    };

    return <AgentContext.Provider value={value}>{children}</AgentContext.Provider>;
}

export function useAgent() {
    return useContext(AgentContext);
}
