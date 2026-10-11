import { Injectable } from "@nestjs/common";
import si from "systeminformation";
import {
    ICpuDynamicInfo,
    ICpuGeneralInfo, IDiskDynamicInfo, IDiskGeneralInfo, IGpuDynamicInfo,
    IHardwareGeneralInfo, IMemDynamicInfo, IMemGeneralInfo, InetworkDynamicInfo, INetworkGeneralInfo,
    IOSGeneralInfo,
    SystemGeneralInfo
} from "@rsm/shared-all";
import {Privilege} from "webdav-server/lib/user/v1/privilege/notused/Privilege.js";

@Injectable()
export class SystemInfoService {

    async getHardwareGeneralInfo() {
        return {
            system: await si.system(),
            bios: await si.bios(),
        } as IHardwareGeneralInfo;
    }

    async getOsGeneralInfo(): Promise<IOSGeneralInfo> {
        return si.osInfo()
    }

    async getCpuGeneralInfo(): Promise<ICpuGeneralInfo> {
        return si.cpu()
    }

    async getCPUDynamicInfo(): Promise<ICpuDynamicInfo> {
        return {
            currentSpeed: await si.cpuCurrentSpeed(),
            temperature: await si.cpuTemperature(),
        }
    }

    async getMemGeneralInfo(): Promise<IMemGeneralInfo[]> {
        return si.memLayout()
    }

    async getMemDynamicInfo(): Promise<IMemDynamicInfo> {
        return si.mem();
    }

    async getGpuDynamicInfo(): Promise<IGpuDynamicInfo[]> {
        return (await si.graphics()).controllers
    }

    async getDiskGeneralInfo(): Promise<IDiskGeneralInfo> {
        return {
            layout: await si.diskLayout(),
            block: await si.blockDevices()
        }
    }

    async getDiskDynamicInfo(): Promise<IDiskDynamicInfo> {
        return {
            io: await si.disksIO(),
            fsSize: await si.fsSize()
        }
    }

    async getNetworkGeneralInfo(): Promise<INetworkGeneralInfo[]> {
        return si.networkInterfaces()
    }

    async getNetworkDynamicInfo(): Promise<InetworkDynamicInfo[]> {
        return si.networkStats()
    }
}
