import { AxiosWrapper } from "./AxiosWrapper";
import {
    IAgent, IHardwareGeneralInfo, ICpuUsageInfo, IMemUsageInfo, IDiskUsageInfo,
    INetworkUsageInfo, IDockerServiceInfo, IDockerContainerInfo, IHistoryQuery, IHistoryResult,
    IFileListResult, IFileOperationResult, IMonitorSnapshot, ILatestSnapshot,
    IOSGeneralInfo, ICpuGeneralInfo, IMemGeneralInfo, IDiskGeneralInfo,
} from "@rsm/shared-all";

export class RestHub {
    private static readonly instance = AxiosWrapper.createInstance({
        timeout: 30_000,
    });

    static getBaseURL() {
        return "http://localhost:16000";
    }

    private static agentHeaders(agentId: number) {
        return {headers: {'rsm-agent-id': agentId}};
    }

    // ===== Agent 管理 =====
    static async getAgents() {
        return this.instance.get<null, IAgent[]>("/api/manager/getAgents", null, {baseURL: RestHub.getBaseURL()});
    }

    static async addAgent(data: Partial<IAgent>) {
        return this.instance.post<Partial<IAgent>, IAgent>("/api/manager/addAgent", data, {baseURL: RestHub.getBaseURL()});
    }

    static async updateAgent(data: Partial<IAgent> & {id: number}) {
        return this.instance.post("/api/manager/updateAgent", data, {baseURL: RestHub.getBaseURL()});
    }

    static async deleteAgent(id: number) {
        return this.instance.post<{id: number}, boolean>("/api/manager/deleteAgent", {id}, {baseURL: RestHub.getBaseURL()});
    }

    // ===== 实时监控 =====
    /** 获取 agent 最新缓存快照（manager 缓存，不实时请求 agent） */
    static async getLatestSnapshot(agentId: number) {
        return this.instance.get<{agentId: number}, ILatestSnapshot>("/api/manager/getLatestSnapshot", {agentId}, {
            baseURL: RestHub.getBaseURL(),
        });
    }

    /** 获取 agent 完整快照（直接经代理请求 agent，用于兜底/调试） */
    static async getAgentSnapshot(agentId: number) {
        return this.instance.get<null, IMonitorSnapshot>("/agent/api/collectSnapshot", null, {
            ...this.agentHeaders(agentId),
            baseURL: RestHub.getBaseURL(),
        });
    }

    static async getAgentCpuUsage(agentId: number) {
        return this.instance.get<null, ICpuUsageInfo>("/agent/api/getCpuUsageInfo", null, {
            ...this.agentHeaders(agentId),
            baseURL: RestHub.getBaseURL(),
        });
    }

    static async getAgentMemUsage(agentId: number) {
        return this.instance.get<null, IMemUsageInfo>("/agent/api/getMemUsageInfo", null, {
            ...this.agentHeaders(agentId),
            baseURL: RestHub.getBaseURL(),
        });
    }

    static async getAgentDiskUsage(agentId: number) {
        return this.instance.get<null, IDiskUsageInfo>("/agent/api/getDiskUsageInfo", null, {
            ...this.agentHeaders(agentId),
            baseURL: RestHub.getBaseURL(),
        });
    }

    static async getAgentNetworkUsage(agentId: number) {
        return this.instance.get<null, INetworkUsageInfo[]>("/agent/api/getNetworkUsageInfo", null, {
            ...this.agentHeaders(agentId),
            baseURL: RestHub.getBaseURL(),
        });
    }

    static async getAgentDockerServiceInfo(agentId: number) {
        return this.instance.get<null, IDockerServiceInfo>("/agent/api/getDockerServiceInfo", null, {
            ...this.agentHeaders(agentId),
            baseURL: RestHub.getBaseURL(),
        });
    }

    static async getAgentContainers(agentId: number) {
        return this.instance.get<null, IDockerContainerInfo[]>("/agent/api/getContainers", null, {
            ...this.agentHeaders(agentId),
            baseURL: RestHub.getBaseURL(),
        });
    }

    static async getAgentHardwareGeneralInfo(agentId: number) {
        return this.instance.get<null, IHardwareGeneralInfo>("/agent/api/getHardwareGeneralInfo", null, {
            ...this.agentHeaders(agentId),
            baseURL: RestHub.getBaseURL(),
        });
    }

    static async getAgentOsGeneralInfo(agentId: number) {
        return this.instance.get<null, IOSGeneralInfo>("/agent/api/getOsGeneralInfo", null, {
            ...this.agentHeaders(agentId),
            baseURL: RestHub.getBaseURL(),
        });
    }

    static async getAgentCpuGeneralInfo(agentId: number) {
        return this.instance.get<null, ICpuGeneralInfo>("/agent/api/getCpuGeneralInfo", null, {
            ...this.agentHeaders(agentId),
            baseURL: RestHub.getBaseURL(),
        });
    }

    static async getAgentMemGeneralInfo(agentId: number) {
        return this.instance.get<null, IMemGeneralInfo[]>("/agent/api/getMemGeneralInfo", null, {
            ...this.agentHeaders(agentId),
            baseURL: RestHub.getBaseURL(),
        });
    }

    static async getAgentDiskGeneralInfo(agentId: number) {
        return this.instance.get<null, IDiskGeneralInfo>("/agent/api/getDiskGeneralInfo", null, {
            ...this.agentHeaders(agentId),
            baseURL: RestHub.getBaseURL(),
        });
    }

    // ===== 历史数据 =====
    static async queryHistory(q: IHistoryQuery) {
        return this.instance.get<null, IHistoryResult>("/api/manager/queryHistory", q as any, {
            baseURL: RestHub.getBaseURL(),
        });
    }

    // ===== 文件管理（经 manager 代理到 agent） =====
    static async listFiles(agentId: number, path: string) {
        return this.instance.get<{path: string}, IFileListResult>("/agent/api/file/list", {path}, {
            ...this.agentHeaders(agentId),
            baseURL: RestHub.getBaseURL(),
        });
    }

    static async readFile(agentId: number, path: string) {
        return this.instance.get<{path: string}, {content: string; isBinary: boolean}>("/agent/api/file/read", {path}, {
            ...this.agentHeaders(agentId),
            baseURL: RestHub.getBaseURL(),
        });
    }

    static async operateFile(agentId: number, op: 'delete' | 'move' | 'copy' | 'mkdir', source: string, target?: string) {
        return this.instance.post<{op: string; source: string; target?: string}, IFileOperationResult>("/agent/api/file/operate", {op, source, target}, {
            ...this.agentHeaders(agentId),
            baseURL: RestHub.getBaseURL(),
        });
    }

    static getFileDownloadUrl(agentId: number, path: string) {
        return `${RestHub.getBaseURL()}/agent/api/file/download?path=${encodeURIComponent(path)}`;
    }
}
