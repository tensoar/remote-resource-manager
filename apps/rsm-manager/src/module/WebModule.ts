import {Module} from "@nestjs/common";
import {OrmModule} from "./OrmModule.js";
import {GatewayService} from "../service/GatewayService.js";
import {AuthService} from "../service/AuthService.js";
import {AgentPresenceService} from "../service/AgentPresenceService.js";
import {ManagerController} from "../controller/ManagerController.js";
import {AgentReportController} from "../controller/AgentReportController.js";
import {AgentAuthController} from "../controller/AgentAuthController.js";
import {AuthController} from "../controller/AuthController.js";

@Module({
    imports: [
        OrmModule,
    ],
    controllers: [
        AuthController,
        ManagerController,
        AgentAuthController,
        AgentReportController
    ],
    providers: [
        GatewayService,
        AuthService,
        AgentPresenceService
    ],
    exports: [
        GatewayService,
        AuthService,
        AgentPresenceService
    ],
})
export class WebModule {}
