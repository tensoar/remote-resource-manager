import {Module} from "@nestjs/common";
import {OrmModule} from "./OrmModule.js";
import {GatewayService} from "../service/GatewayService.js";
import {AuthService} from "../service/AuthService.js";
import {ManagerController} from "../controller/ManagerController.js";
import {AgentReportController} from "../controller/AgentReportController.js";

@Module({
    imports: [
        OrmModule,
    ],
    controllers: [
        ManagerController,
        AgentReportController
    ],
    providers: [
        GatewayService,
        AuthService
    ],
    exports: [
        GatewayService,
        AuthService
    ],
})
export class WebModule {}