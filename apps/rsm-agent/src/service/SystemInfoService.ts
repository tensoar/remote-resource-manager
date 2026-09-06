import { Injectable } from "@nestjs/common";
import si from "systeminformation";
import type { SystemGeneralInfo } from "@rsm/shared-all";

@Injectable()
export class SystemInfoService {

    async getHardwareGeneralInfo() {
        return {
            system: await si.system(),
            bios: await si.bios(),
        };
    }

    async getOsGeneralInfo() {
        return si.osInfo()
    }

    async getCpuGeneralInfo() {
        return si.cpu()
    }

    async getCPUDynamicInfo() {
        return {
            currentSpeed: await si.cpuCurrentSpeed(),
            temperature: await si.cpuTemperature(),
        }
    }

    async getMemGeneralInfo() {
        return si.memLayout()
    }

    async getMemDynamicInfo() {
        return si.mem();
    }

    async getGpuDynamicInfo() {
        return (await si.graphics()).controllers
    }

    async getDiskGeneralInfo() {
        return {
            layout: await si.diskLayout(),
            block: await si.blockDevices()
        }
    }

    async getDiskDynamicInfo() {
        return {
            io: await si.disksIO(),
            fsSize: await si.fsSize()
        }
    }

    async getNetworkGeneralInfo() {
        return si.networkInterfaces()
    }

    async getNetworkDynamicInfo() {
        return si.networkStats()
    }
}
