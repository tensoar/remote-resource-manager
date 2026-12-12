import { AxiosWrapper } from "./AxiosWrapper";
import { AuthStorage } from "./AuthStorage";
import { ServerConfig } from "./ServerConfig";
import { encryptLoginSecret, type LoginChallenge } from "@/util/passwordEncrypt";
import {
    IAgent, IHardwareGeneralInfo, ICpuUsageInfo, IMemUsageInfo, IDiskUsageInfo,
    INetworkUsageInfo, IDockerServiceInfo, IDockerContainerInfo, IHistoryQuery, IHistoryResult,
    IMonitorSnapshot, ILatestSnapshot,
    IOSGeneralInfo, ICpuGeneralInfo, IMemGeneralInfo, IDiskGeneralInfo,
    R,
} from "@rsm/shared-all";

export interface IAuthUser {
    id?: number;
    username: string;
    email: string;
    createTime: number;
}

export interface IAuthResult {
    token: string;
    user: IAuthUser;
}

export interface IAgentCredentialDraft {
    draftId: string;
    publicKey: string;
    token: string;
    expiresInSec: number;
}

export interface IManagerSettings {
    /** agent 注册有效期（分钟），超时未通讯将被标记为未注册 */
    agentValidityMinutes: number;
}

export class RestHub {
    private static readonly instance = AxiosWrapper.createInstance({
        timeout: 30_000,
        validateStatus: () => true,
    }, () => AuthStorage.getToken());

    static getBaseURL() {
        return ServerConfig.getBaseUrl();
    }

    private static agentHeaders(agentId: number) {
        return {headers: {'rsm-agent-id': agentId}};
    }

    // ===== 管理员认证 =====
    static async getAuthStatus() {
        return this.instance.get<null, {needsSetup: boolean}>("/api/auth/status", null, {
            baseURL: RestHub.getBaseURL(),
        });
    }

    /** 获取一次性登录加密挑战（RSA 公钥 + nonce） */
    static async getLoginChallenge() {
        return this.instance.get<null, LoginChallenge>("/api/auth/publicKey", null, {
            baseURL: RestHub.getBaseURL(),
        });
    }

    /** 用服务端公钥加密密码，失败返回 null */
    private static async encryptSecretForRequest(secret: string): Promise<string | null> {
        const challenge = await RestHub.getLoginChallenge();
        if (!challenge.isOk() || !challenge.data) return null;
        try {
            return encryptLoginSecret(challenge.data, secret);
        } catch {
            return null;
        }
    }

    static async login(username: string, password: string) {
        const encryptedPassword = await this.encryptSecretForRequest(password);
        if (!encryptedPassword) {
            return R.fail("获取登录加密密钥失败，请稍后重试");
        }
        return this.instance.post<{username: string; encryptedPassword: string}, IAuthResult>("/api/auth/login", {username, encryptedPassword}, {
            baseURL: RestHub.getBaseURL(),
        });
    }

    static async setup(username: string, password: string, email?: string) {
        const encryptedPassword = await this.encryptSecretForRequest(password);
        if (!encryptedPassword) {
            return R.fail("获取登录加密密钥失败，请稍后重试");
        }
        return this.instance.post<{username: string; encryptedPassword: string; email?: string}, IAuthResult>("/api/auth/setup", {username, encryptedPassword, email}, {
            baseURL: RestHub.getBaseURL(),
        });
    }

    static async me() {
        return this.instance.get<null, IAuthUser>("/api/auth/me", null, {
            baseURL: RestHub.getBaseURL(),
        });
    }

    static async changePassword(oldPassword: string, newPassword: string) {
        // 新旧密码分别使用独立的一次性 nonce 加密
        const [encryptedOldPassword, encryptedNewPassword] = await Promise.all([
            this.encryptSecretForRequest(oldPassword),
            this.encryptSecretForRequest(newPassword),
        ]);
        if (!encryptedOldPassword || !encryptedNewPassword) {
            return R.fail("获取登录加密密钥失败，请稍后重试");
        }
        return this.instance.post<{encryptedOldPassword: string; encryptedNewPassword: string}, boolean>("/api/auth/changePassword", {
            encryptedOldPassword,
            encryptedNewPassword,
        }, {
            baseURL: RestHub.getBaseURL(),
        });
    }

    // ===== Manager 设置 =====
    static async getSettings() {
        return this.instance.get<null, IManagerSettings>("/api/manager/getSettings", null, {
            baseURL: RestHub.getBaseURL(),
        });
    }

    static async updateSettings(data: IManagerSettings) {
        return this.instance.post<IManagerSettings, IManagerSettings>("/api/manager/updateSettings", data, {
            baseURL: RestHub.getBaseURL(),
        });
    }

    // ===== Agent 管理 =====
    static async getAgents() {
        return this.instance.get<null, IAgent[]>("/api/manager/getAgents", null, {baseURL: RestHub.getBaseURL()});
    }

    /** 生成客户端凭据草稿（不写数据库，确认添加后才保存） */
    static async generateAgentCredentials() {
        return this.instance.post<null, IAgentCredentialDraft>("/api/manager/generateAgentCredentials", null, {baseURL: RestHub.getBaseURL()});
    }

    static async addAgent(data: Partial<IAgent> & {draftId: string}) {
        return this.instance.post<Partial<IAgent> & {draftId: string}, IAgent>("/api/manager/addAgent", data, {baseURL: RestHub.getBaseURL()});
    }

    static async updateAgent(data: Partial<IAgent> & {id: number}) {
        return this.instance.post("/api/manager/updateAgent", data, {baseURL: RestHub.getBaseURL()});
    }

    static async deleteAgent(id: number) {
        return this.instance.post<{id: number}, boolean>("/api/manager/deleteAgent", {id}, {baseURL: RestHub.getBaseURL()});
    }

    /** 清除指纹并踢出（下次注册重新信任） */
    static async clearAgentFingerprint(id: number) {
        return this.instance.post<{id: number}, boolean>("/api/manager/clearAgentFingerprint", {id}, {baseURL: RestHub.getBaseURL()});
    }

    /** 踢出：注册状态置为未注册，触发 agent 重新注册 */
    static async kickAgent(id: number) {
        return this.instance.post<{id: number}, boolean>("/api/manager/kickAgent", {id}, {baseURL: RestHub.getBaseURL()});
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

    /** 启动容器 */
    static async startAgentContainer(agentId: number, id: string) {
        return this.instance.post<null, boolean>(`/agent/api/containers/start?id=${encodeURIComponent(id)}`, null, {
            ...this.agentHeaders(agentId),
            baseURL: RestHub.getBaseURL(),
            // docker 停止/重启默认等待 10 秒优雅退出
            timeout: 30_000,
        });
    }

    /** 停止容器 */
    static async stopAgentContainer(agentId: number, id: string) {
        return this.instance.post<null, boolean>(`/agent/api/containers/stop?id=${encodeURIComponent(id)}`, null, {
            ...this.agentHeaders(agentId),
            baseURL: RestHub.getBaseURL(),
            timeout: 30_000,
        });
    }

    /** 重启容器 */
    static async restartAgentContainer(agentId: number, id: string) {
        return this.instance.post<null, boolean>(`/agent/api/containers/restart?id=${encodeURIComponent(id)}`, null, {
            ...this.agentHeaders(agentId),
            baseURL: RestHub.getBaseURL(),
            timeout: 30_000,
        });
    }

    /** 容器 inspect 详情（原始 JSON） */
    static async getAgentContainerInspect(agentId: number, id: string) {
        return this.instance.get<{ id: string }, any>("/agent/api/containerInspect", {id}, {
            ...this.agentHeaders(agentId),
            baseURL: RestHub.getBaseURL(),
            timeout: 30_000,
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

    /**
     * 手动刷新 agent 静态信息（含 SMART）。
     * agent 重新采集后会立即上送一次，返回新的采集时间用于等待 manager 缓存更新。
     */
    static async refreshAgentStaticInfo(agentId: number) {
        return this.instance.get<null, { collectedAt: number; reported: boolean }>("/agent/api/refreshStaticInfo", null, {
            ...this.agentHeaders(agentId),
            baseURL: RestHub.getBaseURL(),
            // smartctl 逐盘采集较慢，放宽单次请求超时
            timeout: 60_000,
        });
    }

    // ===== 历史数据 =====
    static async queryHistory(q: IHistoryQuery) {
        return this.instance.get<null, IHistoryResult>("/api/manager/queryHistory", q as any, {
            baseURL: RestHub.getBaseURL(),
        });
    }
}
