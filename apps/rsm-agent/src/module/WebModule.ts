import {Module} from "@nestjs/common";
import {SystemInfoService} from "../service/SystemInfoService.js";
import {ResourceController} from "../controller/ResourceController.js";

@Module({
    providers: [SystemInfoService],
    exports: [SystemInfoService],
    controllers: [ResourceController]
})
export class WebModule {}