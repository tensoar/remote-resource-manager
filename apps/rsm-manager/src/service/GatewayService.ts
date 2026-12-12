import {HttpCode, HttpStatus, Inject, Injectable} from "@nestjs/common";
import {createProxyMiddleware, RequestHandler} from "http-proxy-middleware";
import {NextFunction, Response} from "express";
import { R } from "@rsm/shared-all";
import { AuthedRequest } from "@rsm/shared-backend";
import {UserService} from "./UserService.js";
import {AgentService} from "./AgentService.js";

@Injectable()
export class GatewayService {
    private readonly proxy: RequestHandler;

    constructor(
        @Inject(UserService) private userService: UserService,
        @Inject(AgentService) private agentService: AgentService,
    ) {
        this.proxy = createProxyMiddleware({
            changeOrigin: true,
            pathRewrite: {'^/agent': ""},
            followRedirects: false,
            proxyTimeout: 30_1000,
            timeout: 30_000,
            router: req => (req as AuthedRequest).agentHost,
            on: {
                error: (err, req, res: any) => {
                    if (res.headersSent) return;
                    res.status(HttpStatus.BAD_GATEWAY).json(R.fail("Failed to connect to agent node: " + err));
                }
            }
        })
    }

    /**
     * 解析目标 agentId。
     * 优先读 header；若没有（系统应用、<Image> 等由原生层直接发起、无法附加 header 的场景），
     * 回退到查询参数 agentId —— 这样下载/预览 URL 可以自包含，不依赖请求头。
     */
    private extractAgentId(req: AuthedRequest) {
        const fromHeader = req.get("rsm-agent-id");
        const fromQuery = (req.query as any)?.agentId;
        const raw = fromHeader ?? (Array.isArray(fromQuery) ? fromQuery[0] : fromQuery);
        if (raw === undefined || raw === null || raw === '') {
            return null;
        }
        const id = parseInt(String(raw), 10);
        if (!id || isNaN(id) || id <= 0) {
            return null;
        }
        return id;
    }

    createMiddleware() {
        return async (req: AuthedRequest, res: Response, next: NextFunction) => {
            const agentId = this.extractAgentId(req);
            if (!agentId) {
                res.status(HttpStatus.BAD_REQUEST).json(R.fail("No agent id specified"));
                return;
            }

            const agent = await this.agentService.getRep().findOne({where: {id: agentId, userId: req.userId}});
            if (!agent) {
                res.status(HttpStatus.NOT_FOUND).json(R.fail("Agent was not found"));
                return;
            }
            if (agent.disabled) {
                res.status(HttpStatus.CONFLICT).json(R.fail("Agent was disabled"));
                return;
            }

            // WebDAV 请求：manager 使用已保存的凭据替换掉管理端 JWT，
            // agent 侧的 WebDAV 中间件使用 HTTP Basic 认证。
            if (req.path.startsWith('/webdav')) {
                const credential = await this.agentService.getWebdavCredentials(agentId);
                if (!credential || !credential.username) {
                    res.status(HttpStatus.FAILED_DEPENDENCY).json(R.fail("该客户端未配置 WebDAV 凭据，请先在设置中填写 WebDAV 用户名和密码"));
                    return;
                }
                const basic = Buffer.from(`${credential.username}:${credential.password}`, 'utf8').toString('base64');
                req.headers.authorization = `Basic ${basic}`;

                // MOVE/COPY 的 Destination 是客户端按 manager 地址生成的，
                // 需要去掉 /agent 前缀，才能对应到 agent 的 WebDAV 路径空间。
                const destination = req.headers.destination;
                if (typeof destination === 'string' && destination.includes('/agent/webdav')) {
                    req.headers.destination = destination.replace('/agent/webdav', '/webdav');
                }
            }

            req.agentHost = agent.getAgentHost();
            return this.proxy(req, res, next);
        }
    }
}