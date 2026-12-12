import {Injectable, Logger} from "@nestjs/common";
import {constants, createHash, createVerify, publicEncrypt, randomUUID} from "node:crypto";
import os from "node:os";
import si from "systeminformation";
import {AgentHeaders, buildHttpBaseUrl, ResponseCode} from "@rsm/shared-all";
import config from "../config/config.js";

const REQUEST_TIMEOUT_MS = 10_000;

/**
 * agent 与 manager 的互信认证。
 * 1. 携带 manager 下发的令牌请求 handshake；
 * 2. 使用本地配置的 RSA 公钥验证 manager 返回的令牌签名；
 * 3. 用公钥加密本机指纹请求 register，manager 解密并保存/比对；
 * 4. 注册成功后才允许上送实时数据。
 */
@Injectable()
export class AuthService {
    private readonly logger = new Logger("AgentAuthService");
    private authenticated = false;
    private registered = false;
    private fingerprint: string | null = null;
    private lastAttemptAt = 0;
    private inFlight: Promise<boolean> | null = null;

    private get managerUrl(): string {
        return buildHttpBaseUrl(config.manager.host, config.manager.port, config.manager.useHttps);
    }

    /** 是否已通过认证且注册成功 */
    isAuthenticated(): boolean {
        return this.authenticated && this.registered;
    }

    /** manager 拒绝上送或连续失败达到阈值时调用，立即重新认证 */
    invalidate() {
        this.authenticated = false;
        this.registered = false;
        this.lastAttemptAt = 0;
    }

    /** 注册失败后的重试间隔（秒），来自 agent 配置，默认 10 秒 */
    private get retryIntervalMs(): number {
        return (config.manager.registrationRetryIntervalSec || 10) * 1000;
    }

    /** 确保完成认证与注册；失败后按配置间隔重试，不阻塞调用方 */
    async ensureAuthenticated(): Promise<boolean> {
        if (this.isAuthenticated()) return true;
        if (this.inFlight) return this.inFlight;
        if (Date.now() - this.lastAttemptAt < this.retryIntervalMs) return false;
        this.lastAttemptAt = Date.now();
        this.inFlight = this.authenticate().finally(() => {
            this.inFlight = null;
        });
        return this.inFlight;
    }

    private async authenticate(): Promise<boolean> {
        const token = (config.app.token || '').trim();
        const publicKey = config.app.publicKey || '';
        if (!token || !publicKey) {
            this.logger.warn('agent token/publicKey 未配置，无法向 manager 认证');
            return false;
        }
        // 一次注册过程（握手 + 注册）共用一个随机会话标志
        const sessionId = randomUUID();
        try {
            if (!await this.handshake(token, publicKey, sessionId)) {
                this.authenticated = false;
                this.registered = false;
                return false;
            }
            this.authenticated = true;
            if (!await this.register(token, publicKey, sessionId)) {
                this.registered = false;
                return false;
            }
            this.registered = true;
            this.logger.log(`authenticated and registered with manager (${this.managerUrl}, session=${sessionId.slice(0, 8)})`);
            return true;
        } catch (e: any) {
            this.authenticated = false;
            this.registered = false;
            this.logger.warn(`authenticate with manager failed (session=${sessionId.slice(0, 8)}): ${e?.message || e}`);
            return false;
        }
    }

    /** 请求 manager 对令牌签名，并用本地公钥验签 */
    private async handshake(token: string, publicKey: string, sessionId: string): Promise<boolean> {
        const resp = await fetch(`${this.managerUrl}/api/agent/auth/handshake`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                [AgentHeaders.token]: token,
                [AgentHeaders.registerSession]: sessionId,
            },
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        const signature = resp.headers.get(AgentHeaders.signature);
        if (!signature) {
            const msg = await this.readMessage(resp);
            this.logger.warn(`handshake rejected: ${msg}`);
            return false;
        }
        const verifier = createVerify('RSA-SHA256');
        verifier.update(token);
        if (!verifier.verify(publicKey, signature, 'base64')) {
            this.logger.warn('handshake signature verification failed');
            return false;
        }
        return true;
    }

    /** 加密本机指纹并请求注册 */
    private async register(token: string, publicKey: string, sessionId: string): Promise<boolean> {
        const fingerprint = await this.getFingerprint();
        const encryptedFingerprint = publicEncrypt({
            key: publicKey,
            padding: constants.RSA_PKCS1_OAEP_PADDING,
            oaepHash: 'sha256',
        }, Buffer.from(fingerprint, 'utf8')).toString('base64');

        const resp = await fetch(`${this.managerUrl}/api/agent/auth/register`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                [AgentHeaders.token]: token,
                [AgentHeaders.registerSession]: sessionId,
            },
            body: JSON.stringify({encryptedFingerprint}),
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        let body: any = null;
        try {
            body = await resp.json();
        } catch {
            // ignore invalid json
        }
        if (body?.code === ResponseCode.OK && body?.data?.registered) {
            this.logger.log(body.data.firstTime ? 'fingerprint registered (first time)' : 'fingerprint verified');
            return true;
        }
        this.logger.warn(`register rejected (session=${sessionId.slice(0, 8)}): ${body?.msg || `http ${resp.status}`}`);
        return false;
    }

    private async readMessage(resp: Response): Promise<string> {
        try {
            const body: any = await resp.json();
            return body?.msg || `http ${resp.status}`;
        } catch {
            return `http ${resp.status}`;
        }
    }

    /**
     * 计算机器指纹：优先取底层硬件 UUID，退化到主板序列号、系统序列号，
     * 最终做 sha256 安全哈希。
     */
    async getFingerprint(): Promise<string> {
        if (this.fingerprint) return this.fingerprint;
        let raw = '';
        try {
            const uuidData = await si.uuid();
            raw = uuidData?.hardware || '';
        } catch {
            // ignore
        }
        if (!raw) {
            try {
                raw = (await si.system())?.uuid || '';
            } catch {
                // ignore
            }
        }
        if (!raw) {
            try {
                raw = (await si.baseboard())?.serial || '';
            } catch {
                // ignore
            }
        }
        if (!raw) {
            try {
                raw = (await si.osInfo())?.serial || '';
            } catch {
                // ignore
            }
        }
        if (!raw) {
            raw = `${os.hostname()}-${process.platform}-${process.arch}`;
        }
        this.fingerprint = createHash('sha256').update(raw).digest('hex');
        return this.fingerprint;
    }
}
