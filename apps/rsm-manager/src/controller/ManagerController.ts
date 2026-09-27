import {Controller, Get, Inject, Req, Res} from "@nestjs/common";
import { InjectUser } from "@rsm/shared-backend";
import { R } from "@rsm/shared-all";
import {User} from "../entity/User.js";
import {UserService} from "../service/UserService.js";
import {AgentService} from "../service/AgentService.js";

@Controller('/api/manager')
export class ManagerController {
    constructor(
        @Inject(UserService) private readonly userService: UserService,
        @Inject(AgentService) private readonly agentService: AgentService,
    ) {
    }

    @Get("/getAgents")
    async getAgents(@InjectUser("id") userId: number) {
        return R.ok(await this.agentService.getRep().find({where: {userId: userId}}));
    }
}