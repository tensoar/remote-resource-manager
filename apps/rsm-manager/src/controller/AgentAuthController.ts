import {Body, Controller, Headers, Inject, Logger, Post, Req, Res} from "@nestjs/common";
import type {Response} from "express";
import {AgentHeaders, R} from "@rsm/shared-all";
import type {AuthedRequest} from "@rsm/shared-backend";
import {createSign, privateDecrypt, constants} from "node:crypto";
import {AgentService} from "../service/AgentService.js";
import {AgentPresenceService} from "../service/AgentPresenceService.js";

const FINGERPRINT_PATTERN = /^[a-f0-9]{64}$/;

/**
 * agent 与 manager 的互信认证接口。
 * 流程：
 * 1. agent 携带令牌请求 handshake；
 * 2. manager 校验令牌后，用对应 RSA 私钥对令牌签名并通过响应头返回；
 * 3. agent 用本地配置的公钥验签；
 * 4. agent 用公钥加密机器指纹后请求 register，manager 用私钥解密并比对。
 * 注意：认证/注册接口永远不要求管理员 JWT；即使指纹不匹配也不屏蔽这两个接口。
 */
@Controller('/api/agent/auth')
export class AgentAuthController {
    private readonly logger = new Logger("AgentAuth");

    constructor(
        @Inject(AgentService) private readonly agentService: AgentService,
        @Inject(AgentPresenceService) private readonly presenceService: AgentPresenceService,
    ) {
    }

    @Post('/handshake')
    async handshake(
        @Req() req: AuthedRequest,
        @Res({passthrough: true}) res: Response,
        @Headers(AgentHeaders.registerSession) session?: string,
    ) {
        const token = this.extractToken(req);
        if (!token) return R.fail('缺少客户端令牌');
        const agent = await this.agentService.getRep().findOne({where: {token}});
        if (!agent) return R.fail('客户端令牌无效');
        if (agent.disabled) return R.fail('客户端已被禁用');
        try {
            const signature = createSign('RSA-SHA256')
                .update(token)
                .sign(agent.privateKey, 'base64');
            res.setHeader(AgentHeaders.signature, signature);
            this.logger.log(`handshake success agent=${agent.id} session=${session || '-'}`);
            return R.ok({signed: true});
        } catch (e: any) {
            return R.fail(`令牌签名失败: ${e?.message || e}`);
        }
    }

    @Post('/register')
    async register(
        @Req() req: AuthedRequest,
        @Body() body: {encryptedFingerprint?: string},
        @Headers(AgentHeaders.registerSession) session?: string,
    ) {
        const token = this.extractToken(req);
        if (!token) return R.fail('缺少客户端令牌');
        const agent = await this.agentService.getRep().findOne({where: {token}});
        if (!agent) return R.fail('客户端令牌无效');
        if (agent.disabled) return R.fail('客户端已被禁用');
        if (!body?.encryptedFingerprint) return R.fail('缺少客户端指纹');

        let fingerprint: string;
        try {
            fingerprint = privateDecrypt({
                key: agent.privateKey,
                padding: constants.RSA_PKCS1_OAEP_PADDING,
                oaepHash: 'sha256',
            }, Buffer.from(body.encryptedFingerprint, 'base64')).toString('utf8');
        } catch (e: any) {
            return R.fail(`指纹解密失败: ${e?.message || e}`);
        }
        if (!FINGERPRINT_PATTERN.test(fingerprint)) {
            return R.fail('客户端指纹格式无效');
        }

        if (agent.fingerprint) {
            if (agent.fingerprint !== fingerprint) {
                // 指纹不一致：拒绝注册与实时数据上送，但认证/注册接口本身保持可用
                if (agent.registered) {
                    agent.registered = false;
                    await this.agentService.getRep().save(agent);
                }
                this.presenceService.markUnregistered(agent.id!);
                this.logger.warn(`register rejected (fingerprint mismatch) agent=${agent.id} session=${session || '-'}`);
                return R.fail('客户端指纹不匹配，注册被拒绝');
            }
            agent.registered = true;
            agent.lastAuthTime = Date.now();
            await this.agentService.getRep().save(agent);
            this.presenceService.touch(agent.id!);
            this.logger.log(`register success agent=${agent.id} session=${session || '-'} firstTime=false`);
            return R.ok({registered: true, firstTime: false});
        }

        // 首次接入：保存指纹
        agent.fingerprint = fingerprint;
        agent.registered = true;
        agent.lastAuthTime = Date.now();
        await this.agentService.getRep().save(agent);
        this.presenceService.touch(agent.id!);
        this.logger.log(`register success agent=${agent.id} session=${session || '-'} firstTime=true`);
        return R.ok({registered: true, firstTime: true});
    }

    private extractToken(req: AuthedRequest): string {
        const raw = req.headers[AgentHeaders.token];
        return (Array.isArray(raw) ? raw[0] : raw || '').trim();
    }
}
