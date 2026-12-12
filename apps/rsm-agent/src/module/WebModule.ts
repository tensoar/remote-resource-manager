import {Module} from "@nestjs/common";
import {SystemInfoService} from "../service/SystemInfoService.js";
import {DockerService} from "../service/DockerService.js";
import {ReporterService} from "../service/ReporterService.js";
import {AuthService} from "../service/AuthService.js";
import {ResourceController} from "../controller/ResourceController.js";

@Module({
    // 文件管理统一走 WebDAV 中间件（main.ts 中挂载），不再提供自定义文件 API
    providers: [SystemInfoService, DockerService, AuthService, ReporterService],
    exports: [SystemInfoService, DockerService],
    controllers: [ResourceController]
})
export class WebModule {}