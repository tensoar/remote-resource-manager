import {Inject, Injectable} from "@nestjs/common";
import {InjectRepository} from "@nestjs/typeorm";
import {Agent} from "../entity/Agent.js";
import {AgentWebdavCredential} from "../entity/AgentWebdavCredential.js";
import {In, Repository} from "typeorm";
import {BaseService} from "./BaseService.js";
import {generateKeyPairSync, randomUUID} from "node:crypto";
import type {IAgent} from "@rsm/shared-all";
import {CryptoService} from "./CryptoService.js";

export interface AgentCredentialDraft {
    draftId: string;
    token: string;
    publicKey: string;
    privateKey: string;
    expiresAt: number;
}

/** 未确认的客户端凭据草稿有效期 */
const DRAFT_TTL_MS = 10 * 60 * 1000;

@Injectable()
export class AgentService extends BaseService<Agent> {
    /** 仅存内存：用户点“添加”后生成，确认添加后才写入数据库 */
    private readonly drafts = new Map<string, AgentCredentialDraft>();

    constructor(
        @InjectRepository(Agent) private readonly agentRepository: Repository<Agent>,
        @InjectRepository(AgentWebdavCredential) private readonly webdavRepository: Repository<AgentWebdavCredential>,
        @Inject(CryptoService) private readonly cryptoService: CryptoService,
    ) {
        super(agentRepository);
    }

    /**
     * 生成一组客户端凭据草稿（RSA 密钥对 + uuid v4 令牌）。
     * 私钥只保存在内存草稿中，随确认添加写入数据库。
     */
    createCredentialDraft(): AgentCredentialDraft {
        const {publicKey, privateKey} = generateKeyPairSync('rsa', {
            modulusLength: 2048,
            publicKeyEncoding: {type: 'spki', format: 'pem'},
            privateKeyEncoding: {type: 'pkcs8', format: 'pem'},
        });
        const draft: AgentCredentialDraft = {
            draftId: randomUUID(),
            token: randomUUID(),
            publicKey,
            privateKey,
            expiresAt: Date.now() + DRAFT_TTL_MS,
        };
        this.cleanupDrafts();
        this.drafts.set(draft.draftId, draft);
        return draft;
    }

    /** 取出并销毁草稿；不存在或已过期返回 null */
    consumeCredentialDraft(draftId: string): AgentCredentialDraft | null {
        const draft = this.drafts.get(draftId);
        if (!draft) return null;
        this.drafts.delete(draftId);
        if (draft.expiresAt < Date.now()) return null;
        return draft;
    }

    private cleanupDrafts() {
        const now = Date.now();
        for (const [id, draft] of this.drafts) {
            if (draft.expiresAt < now) this.drafts.delete(id);
        }
    }

    /** 新增 agent */
    async createAgent(data: Partial<Agent> & {webdavPassword?: string}): Promise<Agent> {
        const agent = new Agent();
        agent.userId = data.userId ?? 0;
        agent.name = data.name ?? '';
        agent.ip = data.ip ?? '';
        agent.port = data.port ?? 16700;
        agent.token = data.token ?? '';
        agent.privateKey = data.privateKey ?? '';
        agent.publicKey = data.publicKey ?? '';
        agent.fingerprint = null;
        agent.registered = false;
        agent.disabled = data.disabled ?? false;
        agent.createTime = Date.now();
        const saved = await this.agentRepository.save(agent);
        const webdavUsername = data.webdavUsername ?? '';
        const webdavPassword = data.webdavPassword ?? '';
        if (webdavUsername || webdavPassword) {
            await this.saveWebdavCredentials(saved.id!, webdavUsername, webdavPassword);
        }
        saved.webdavUsername = webdavUsername || undefined;
        return saved;
    }

    /** 更新 agent（不允许修改 token / 密钥 / 指纹） */
    async updateAgent(id: number, data: Partial<Agent> & {webdavPassword?: string}): Promise<Agent | null> {
        const agent = await this.agentRepository.findOne({where: {id}});
        if (!agent) return null;
        if (data.name !== undefined) agent.name = data.name;
        if (data.ip !== undefined) agent.ip = data.ip;
        if (data.port !== undefined) agent.port = data.port;
        if (data.disabled !== undefined) agent.disabled = data.disabled;

        if (data.webdavUsername !== undefined || data.webdavPassword) {
            const existing = await this.webdavRepository.findOne({where: {agentId: id}});
            const username = data.webdavUsername !== undefined ? data.webdavUsername : (existing?.username ?? '');
            // 密码留空表示不修改
            const passwordEnc = data.webdavPassword
                ? this.cryptoService.encrypt(data.webdavPassword)
                : (existing?.passwordEnc ?? '');
            await this.webdavRepository.save({agentId: id, username, passwordEnc});
            agent.webdavUsername = username || undefined;
        } else {
            const existing = await this.webdavRepository.findOne({where: {agentId: id}});
            agent.webdavUsername = existing?.username || undefined;
        }
        return this.agentRepository.save(agent);
    }

    /** 删除 agent 及其 WebDAV 凭据 */
    async deleteAgent(id: number): Promise<boolean> {
        await this.webdavRepository.delete({agentId: id});
        const res = await this.agentRepository.delete({id});
        return (res.affected ?? 0) > 0;
    }

    /** 清除指纹并同时踢出（注册状态置为无效） */
    async clearFingerprint(id: number): Promise<void> {
        await this.agentRepository.update({id}, {fingerprint: null, registered: false});
    }

    /** 踢出 agent：仅将注册状态置为无效 */
    async kickAgent(id: number): Promise<void> {
        await this.agentRepository.update({id}, {registered: false});
    }

    /** 为 agent 列表补充 WebDAV 用户名 */
    async attachWebdavUsernames(agents: Agent[]): Promise<Agent[]> {
        if (agents.length === 0) return agents;
        const ids = agents.map(a => a.id!).filter(Boolean);
        const credentials = await this.webdavRepository.find({where: {agentId: In(ids)}});
        const map = new Map(credentials.map(c => [c.agentId, c.username]));
        for (const agent of agents) {
            agent.webdavUsername = map.get(agent.id!) || undefined;
        }
        return agents;
    }

    /** 获取解密后的 WebDAV 凭据（供 manager 访问 agent WebDAV 使用） */
    async getWebdavCredentials(agentId: number): Promise<{username: string; password: string} | null> {
        const credential = await this.webdavRepository.findOne({where: {agentId}});
        if (!credential) return null;
        let password = '';
        if (credential.passwordEnc) {
            try {
                password = this.cryptoService.decrypt(credential.passwordEnc);
            } catch {
                password = '';
            }
        }
        return {username: credential.username, password};
    }

    private async saveWebdavCredentials(agentId: number, username: string, plainPassword: string): Promise<void> {
        const passwordEnc = plainPassword ? this.cryptoService.encrypt(plainPassword) : '';
        await this.webdavRepository.save({agentId, username, passwordEnc});
    }

    /** 去掉敏感字段（privateKey / WebDAV 密码），供接口返回 */
    sanitize(agent: Agent): IAgent {
        return {
            id: agent.id,
            userId: agent.userId,
            name: agent.name,
            ip: agent.ip,
            port: agent.port,
            publicKey: agent.publicKey,
            token: agent.token,
            fingerprint: agent.fingerprint ?? null,
            registered: agent.registered,
            disabled: agent.disabled,
            webdavUsername: agent.webdavUsername,
            createTime: agent.createTime,
        };
    }
}
