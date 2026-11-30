import {Injectable} from "@nestjs/common";
import si from "systeminformation";
import {
    ICpuDynamicInfo,
    ICpuGeneralInfo, ICpuUsageInfo, IDiskDynamicInfo, IDiskGeneralInfo, IDiskUsageInfo, IGpuDynamicInfo,
    IHardwareGeneralInfo, IMemDynamicInfo, IMemGeneralInfo, IMemUsageInfo, IMonitorSnapshot, INetworkGeneralInfo,
    InetworkDynamicInfo, INetworkUsageInfo, IStaticInfo,
    IOSGeneralInfo,
    SystemGeneralInfo
} from "@rsm/shared-all";
import {DockerService} from "./DockerService.js";

@Injectable()
export class SystemInfoService {

    constructor(private readonly dockerService: DockerService) {
    }

    async getHardwareGeneralInfo(): Promise<IHardwareGeneralInfo> {
        const [system, bios, baseboard] = await Promise.all([
            si.system(),
            si.bios(),
            si.baseboard(),
        ]);
        return {
            system,
            bios,
            baseboard: {
                manufacturer: baseboard.manufacturer || '',
                model: baseboard.model || '',
                version: baseboard.version || '',
                serial: baseboard.serial || '',
                assetTag: (baseboard as any).assetTag,
            },
        };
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

    /** 获取 CPU 使用率（含逐核） */
    async getCpuUsageInfo(): Promise<ICpuUsageInfo> {
        const load = await si.currentLoad();
        const speed = await si.cpuCurrentSpeed();
        const temp = await si.cpuTemperature();
        return {
            load: load.currentLoad,
            loadPerCore: load.cpus.map((c: any) => c.load),
            loadUser: load.currentLoadUser,
            loadSystem: load.currentLoadSystem,
            loadIdle: load.currentLoadIdle,
            loadNice: load.currentLoadNice ?? 0,
            loadIrq: load.currentLoadIrq ?? 0,
            currentSpeed: speed.avg,
            temperature: temp.main,
        };
    }

    async getMemGeneralInfo(): Promise<IMemGeneralInfo[]> {
        return si.memLayout()
    }

    async getMemDynamicInfo(): Promise<IMemDynamicInfo> {
        return si.mem();
    }

    /** 获取内存使用率 */
    async getMemUsageInfo(): Promise<IMemUsageInfo> {
        const mem = await si.mem();
        const total = mem.total || 1;
        const swapTotal = mem.swaptotal || 0;
        return {
            total: mem.total,
            used: mem.used,
            free: mem.free,
            available: mem.available,
            usagePercent: ((mem.used / total) * 100),
            active: mem.active ?? 0,
            buffcache: mem.buffcache ?? 0,
            cached: mem.cached ?? 0,
            buffers: mem.buffers ?? 0,
            reclaimable: (mem as any).reclaimable ?? 0,
            swapTotal: mem.swaptotal,
            swapUsed: mem.swapused,
            swapUsagePercent: swapTotal > 0 ? ((mem.swapused / swapTotal) * 100) : 0,
        };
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

    /** 获取磁盘使用率与 IO 速率 */
    async getDiskUsageInfo(): Promise<IDiskUsageInfo> {
        const io = await si.disksIO();
        const fsSize = await si.fsSize();
        return {
            fsSize: fsSize.map((f: any) => ({
                fs: f.fs,
                type: f.type,
                mount: f.mount,
                size: f.size,
                used: f.used,
                available: f.available,
                use: f.use,
            })),
            ioReadSec: io?.rIO_sec ?? 0,
            ioWriteSec: io?.wIO_sec ?? 0,
        };
    }

    async getNetworkGeneralInfo(): Promise<INetworkGeneralInfo[]> {
        return si.networkInterfaces()
    }

    async getNetworkDynamicInfo(): Promise<InetworkDynamicInfo[]> {
        return si.networkStats()
    }

    /** 获取网络收发速率 */
    async getNetworkUsageInfo(): Promise<INetworkUsageInfo[]> {
        const stats = await si.networkStats();
        return stats.map((s: any) => ({
            iface: s.iface,
            operstate: s.operstate,
            rxSec: s.rx_sec ?? 0,
            txSec: s.tx_sec ?? 0,
            rxBytes: s.rx_bytes ?? 0,
            txBytes: s.tx_bytes ?? 0,
        }));
    }

    /** 一次性采集完整监控快照（供 manager 定时拉取/agent 主动上报） */
    async collectSnapshot(): Promise<IMonitorSnapshot> {
        const [cpu, mem, disk, network] = await Promise.all([
            this.getCpuUsageInfo(),
            this.getMemUsageInfo(),
            this.getDiskUsageInfo(),
            this.getNetworkUsageInfo(),
        ]);

        const snapshot: IMonitorSnapshot = {
            ts: Date.now(),
            cpu,
            mem,
            disk,
            network,
        };

        // docker 可选采集
        try {
            const docker = await this.dockerService.getDockerServiceInfo();
            snapshot.docker = docker;
            if (docker.enabled && docker.connected) {
                snapshot.containers = await this.dockerService.getContainers();
            }
        } catch (e) {
            // docker 采集失败不影响主指标
        }

        return snapshot;
    }

    /** 采集静态硬件信息（变化极小，agent 上送时附带） */
    async collectStaticInfo(): Promise<IStaticInfo> {
        const [os, cpu, mem, disk, hardware, network, gpus] = await Promise.all([
            this.getOsGeneralInfo(),
            this.getCpuGeneralInfo(),
            this.getMemGeneralInfo(),
            this.getDiskGeneralInfo(),
            this.getHardwareGeneralInfo(),
            this.getNetworkGeneralInfo(),
            this.getGpuDynamicInfo(),
        ]);
        return {os, cpu, mem, disk, hardware, network, gpus};
    }
}
