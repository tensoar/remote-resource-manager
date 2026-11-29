import {Controller, Get, Inject} from "@nestjs/common";
import { SystemInfoService } from "../service/SystemInfoService.js";
import { DockerService } from "../service/DockerService.js";
import { R } from "@rsm/shared-all";

@Controller('api')
export class ResourceController {
    constructor(
        @Inject(SystemInfoService) private readonly systemInfoService: SystemInfoService,
        @Inject(DockerService) private readonly dockerService: DockerService,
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

    @Get('getCpuUsageInfo')
    async getCpuUsageInfo() {
        return R.ok(await this.systemInfoService.getCpuUsageInfo());
    }

    @Get('getMemGeneralInfo')
    async getMemGeneralInfo() {
        return R.ok(await this.systemInfoService.getMemGeneralInfo());
    }

    @Get('getMemDynamicInfo')
    async getMemDynamicInfo() {
        return R.ok(await this.systemInfoService.getMemDynamicInfo());
    }

    @Get('getMemUsageInfo')
    async getMemUsageInfo() {
        return R.ok(await this.systemInfoService.getMemUsageInfo());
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

    @Get('getDiskUsageInfo')
    async getDiskUsageInfo() {
        return R.ok(await this.systemInfoService.getDiskUsageInfo());
    }

    @Get('getNetworkGeneralInfo')
    async getNetworkGeneralInfo() {
        return R.ok(await this.systemInfoService.getNetworkGeneralInfo());
    }

    @Get('getNetworkDynamicInfo')
    async getNetworkDynamicInfo() {
        return R.ok(await this.systemInfoService.getNetworkDynamicInfo());
    }

    @Get('getNetworkUsageInfo')
    async getNetworkUsageInfo() {
        return R.ok(await this.systemInfoService.getNetworkUsageInfo());
    }

    @Get('getDockerServiceInfo')
    async getDockerServiceInfo() {
        return R.ok(await this.dockerService.getDockerServiceInfo());
    }

    @Get('getContainers')
    async getContainers() {
        return R.ok(await this.dockerService.getContainers());
    }

    /** 一次性采集完整监控快照 */
    @Get('collectSnapshot')
    async collectSnapshot() {
        return R.ok(await this.systemInfoService.collectSnapshot());
    }
}