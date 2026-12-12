import {Controller, Get, Inject, Post, Query} from "@nestjs/common";
import { SystemInfoService } from "../service/SystemInfoService.js";
import { DockerService } from "../service/DockerService.js";
import { ReporterService } from "../service/ReporterService.js";
import { R } from "@rsm/shared-all";

@Controller('api')
export class ResourceController {
    constructor(
        @Inject(SystemInfoService) private readonly systemInfoService: SystemInfoService,
        @Inject(DockerService) private readonly dockerService: DockerService,
        @Inject(ReporterService) private readonly reporterService: ReporterService,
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

    /** 启动容器（用户已在界面确认，agent 仅执行受 token 鉴权的控制指令） */
    @Post('containers/start')
    async startContainer(@Query('id') id?: string) {
        if (!id) return R.fail('缺少容器 ID');
        try {
            await this.dockerService.startContainer(id);
            return R.ok(true);
        } catch (e: any) {
            return R.fail(`启动容器失败：${e?.message || e}`);
        }
    }

    /** 停止容器（界面已二次确认） */
    @Post('containers/stop')
    async stopContainer(@Query('id') id?: string) {
        if (!id) return R.fail('缺少容器 ID');
        try {
            await this.dockerService.stopContainer(id);
            return R.ok(true);
        } catch (e: any) {
            return R.fail(`停止容器失败：${e?.message || e}`);
        }
    }

    /** 重启容器（界面已二次确认） */
    @Post('containers/restart')
    async restartContainer(@Query('id') id?: string) {
        if (!id) return R.fail('缺少容器 ID');
        try {
            await this.dockerService.restartContainer(id);
            return R.ok(true);
        } catch (e: any) {
            return R.fail(`重启容器失败：${e?.message || e}`);
        }
    }

    /** 容器 inspect 详情（原始 JSON） */
    @Get('containerInspect')
    async containerInspect(@Query('id') id?: string) {
        if (!id) return R.fail('缺少容器 ID');
        try {
            return R.ok(await this.dockerService.inspectContainer(id));
        } catch (e: any) {
            return R.fail(`读取容器详情失败：${e?.message || e}`);
        }
    }

    /** 一次性采集完整监控快照 */
    @Get('collectSnapshot')
    async collectSnapshot() {
        return R.ok(await this.systemInfoService.collectSnapshot());
    }

    /**
     * 手动刷新静态信息（含 SMART）。
     * 重新采集后立即向 manager 上送一次，使界面尽快看到最新值与上报时间。
     */
    @Get('refreshStaticInfo')
    async refreshStaticInfo() {
        const info = await this.systemInfoService.refreshStaticInfo();
        const reported = await this.reporterService.report();
        return R.ok({collectedAt: info.collectedAt ?? Date.now(), reported});
    }
}