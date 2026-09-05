import {Controller, Get, Inject} from "@nestjs/common";
import { SystemInfoService } from "../service/SystemInfoService.js";

@Controller('api')
export class ResourceController {
    constructor(
        @Inject(SystemInfoService) private readonly systemInfoService: SystemInfoService
    ) {}

    @Get('getGeneralInfo')
    async getGeneralInfo() {
        return this.systemInfoService.getGeneralInfo();
    }
}