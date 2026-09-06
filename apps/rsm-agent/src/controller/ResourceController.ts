import {Controller, Get, Inject} from "@nestjs/common";
import { SystemInfoService } from "../service/SystemInfoService.js";
import { R } from "@rsm/shared-all";

@Controller('api')
export class ResourceController {
    constructor(
        @Inject(SystemInfoService) private readonly systemInfoService: SystemInfoService
    ) {}

    @Get('getHardwareGeneralInfo')
    async getHardwareGeneralInfo() {
        return R.ok(await this.systemInfoService.getHardwareGeneralInfo());
    }

    @Get('getOsGeneralInfo')
    async getOsGeneralInfo() {
        return R.ok(await this.systemInfoService.getOsGeneralInfo());
    }

    @Get('getCpuGeneralInfo')
    async getCpuGeneralInfo() {
        return R.ok(await this.systemInfoService.getCpuGeneralInfo());
    }

    @Get('getCpuDynamicInfo')
    async getCPUDynamicInfo() {
        return R.ok(await this.systemInfoService.getCPUDynamicInfo());
    }

    @Get('getMemGeneralInfo')
    async getMemGeneralInfo() {
        return R.ok(await this.systemInfoService.getMemGeneralInfo());
    }

    @Get('getMemDynamicInfo')
    async getMemDynamicInfo() {
        return R.ok(await this.systemInfoService.getMemDynamicInfo());
    }

    @Get('getGpuDynamicInfo')
    async getGpuDynamicInfo() {
        return R.ok(await this.systemInfoService.getGpuDynamicInfo());
    }

    @Get('getDiskGeneralInfo')
    async getDiskGeneralInfo() {
        return R.ok(await this.systemInfoService.getDiskGeneralInfo());
    }

    @Get('getDiskDynamicInfo')
    async getDynamicDiskInfo() {
        return R.ok(await this.systemInfoService.getDiskDynamicInfo());
    }

    @Get('getNetworkGeneralInfo')
    async getNetworkGeneralInfo() {
        return R.ok(await this.systemInfoService.getNetworkGeneralInfo());
    }

    @Get('getNetworkDynamicInfo')
    async getNetworkDynamicInfo() {
        return R.ok(await this.systemInfoService.getNetworkDynamicInfo());
    }
}