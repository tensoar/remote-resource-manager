import {Module} from "@nestjs/common";
import {OrmModule} from "./OrmModule.js";
import {GatewayService} from "../service/GatewayService.js";
import {AuthService} from "../service/AuthService.js";

@Module({
    imports: [
        OrmModule,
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