import {Module} from "@nestjs/common";
import {SystemInfoService} from "../service/SystemInfoService.js";
import {DockerService} from "../service/DockerService.js";
import {FileService} from "../service/FileService.js";
import {ReporterService} from "../service/ReporterService.js";
import {ResourceController} from "../controller/ResourceController.js";
import {FileController} from "../controller/FileController.js";

@Module({
    providers: [SystemInfoService, DockerService, FileService, ReporterService],
    exports: [SystemInfoService, DockerService, FileService],
    controllers: [ResourceController, FileController]
})
export class WebModule {}