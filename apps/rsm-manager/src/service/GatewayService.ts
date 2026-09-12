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
                    res.status(HttpStatus.OK).json(R.fail("Failed to connect to agent node: " + err));
                }
            }
        })
    }

    private extractAgentId(req: AuthedRequest) {
        const header = req.get("rsm-agent-id");
        if (!header) {
            return null;
        }
        const id = parseInt(header, 10);
        if (!id || isNaN(id) || id <= 0) {
            return null;
        }
        return id;
    }

    createMiddleware() {
        return async (req: AuthedRequest, res: Response, next: NextFunction) => {
            const agentId = this.extractAgentId(req);
            if (!agentId) {
                res.status(HttpStatus.OK).json(R.fail("No agent id specified"));
                return;
            }

            const agent = await this.agentService.getRep().findOne({where: {id: agentId, userId: req.userId}});
            if (!agent) {
                res.status(HttpStatus.OK).json(R.fail("Agent was not found"));
                return;
            }
            if (agent.disabled) {
                res.status(HttpStatus.OK).json(R.fail("Agent was disabled"));
            }
            req.agentHost = agent.getAgentHost();
            return this.proxy(req, res, next);
        }
    }
}