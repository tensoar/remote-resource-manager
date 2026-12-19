import {Inject, Injectable, Logger} from "@nestjs/common";
import si from "systeminformation";
import os from "node:os";
import path from "node:path";
import {existsSync} from "node:fs";
import {readFile} from "node:fs/promises";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {
    ICpuDynamicInfo,
    ICpuGeneralInfo, ICpuUsageInfo, IDiskDynamicInfo, IDiskGeneralInfo, IDiskUsageInfo, IGpuDynamicInfo,
    IHardwareGeneralInfo, IMemDynamicInfo, IMemGeneralInfo, IMemUsageInfo, IMonitorSnapshot, INetworkGeneralInfo,
    InetworkDynamicInfo, INetworkUsageInfo, IStaticInfo,
    IOSGeneralInfo
} from "@rsm/shared-all";
import {DockerService} from "./DockerService.js";
import {collectHostFsSize, resolveDisksOfDevice, resolveSysBases} from "../util/hostDisk.js";

/**
 * 单项采集超时（毫秒）。
 * 采集周期由 reportIntervalSec 决定（默认 2~3 秒），任何单项采集都不允许把整个周期拖长。
 * 超时后回退到上一次成功值，保证曲线不断点、周期不漂移。
 */
const COLLECT_TIMEOUT_MS = 1500;
/** 慢采集告警阈值（毫秒），超过即打印耗时，便于定位拖慢周期的元凶 */
const SLOW_COLLECT_MS = 800;
/** smartctl 单盘读取超时 */
const SMARTCTL_TIMEOUT_MS = 8000;
/** 静态信息（含 SMART）自动刷新周期：30 分钟 */
const STATIC_INFO_TTL_MS = 30 * 60 * 1000;
/** 静态信息自动采集失败后的重试间隔，避免每个上报周期都重复拉起慢采集 */
const STATIC_INFO_RETRY_MS = 5 * 60 * 1000;

const execFileAsync = promisify(execFile);

const EMPTY_CPU: ICpuUsageInfo = {
    load: 0, loadPerCore: [], loadUser: 0, loadSystem: 0, loadIdle: 0,
    loadNice: 0, loadIrq: 0, loadAvg1: 0, loadAvg5: 0, loadAvg15: 0,
    currentSpeed: 0, temperature: 0,
};
const EMPTY_MEM: IMemUsageInfo = {
    total: 0, used: 0, free: 0, available: 0, usagePercent: 0,
    active: 0, buffcache: 0, cached: 0, buffers: 0, reclaimable: 0,
    swapTotal: 0, swapUsed: 0, swapUsagePercent: 0,
};
const EMPTY_DISK: IDiskUsageInfo = {fsSize: [], ioReadSec: 0, ioWriteSec: 0, perDisk: []};

@Injectable()
export class SystemInfoService {
    private readonly logger = new Logger("SystemInfoService");
    /** 上一次磁盘扇区统计，用于计算各物理磁盘实时 IO 速率 */
    private lastDiskStat: { ts: number; stats: Record<string, { r: number; w: number }> } | null = null;
    /** Windows 无原生 loadavg 时，用 CPU 使用率计算 1/5/15 分钟指数移动平均 */
    private loadAvgFallback: { ts: number; avg1: number; avg5: number; avg15: number } | null = null;
    /** 尚未返回的采集任务：name -> Promise。用于避免卡死时反复拉起新的子进程 */
    private readonly inflight = new Map<string, Promise<any>>();
    /** 各采集项最近一次成功结果，超时/失败时回退 */
    private readonly lastGood = new Map<string, any>();
    /** 已告警过的采集项，避免每个周期刷屏 */
    private readonly warned = new Set<string>();
    /** smartctl 失败只提示一次 */
    private smartWarned = false;
    /** 宿主机挂载点采集已提示过启用 */
    private hostFsLogged = false;
    /** 宿主机挂载点采集失败只提示一次 */
    private hostFsWarned = false;
    /** 静态信息（含 SMART）缓存与最近一次采集完成时间 */
    private staticInfoCache: IStaticInfo | null = null;
    private staticInfoCollectedAt = 0;
    /** 进行中的静态信息采集任务，避免并发重复采集 */
    private staticInfoInflight: Promise<IStaticInfo> | null = null;
    /** 最近一次自动采集失败时间，用于失败退避 */
    private staticInfoFailedAt = 0;

    // tsx/esbuild 不生成 design:paramtypes 元数据，必须显式 @Inject，否则 dockerService 为 undefined
    constructor(@Inject(DockerService) private readonly dockerService: DockerService) {
    }

    /**
     * 带超时与兜底的采集包装。
     * 1. 超时后回退到上一次成功值（首次则用空值），单个采集项卡死不会拖长上报周期；
     * 2. 上一轮未返回时复用同一个 Promise，不再重复拉起子进程，避免进程堆积；
     * 3. 耗时超过阈值或发生超时时打印日志，便于直接定位是哪一项拖慢了周期。
     */
    private async guard<T>(name: string, fn: () => Promise<T>, fallback: T, timeoutMs = COLLECT_TIMEOUT_MS): Promise<T> {
        const started = Date.now();
        let task = this.inflight.get(name) as Promise<T> | undefined;
        if (task) {
            this.logger.warn(`[${name}] 上一轮采集仍未返回，复用进行中的请求（不再重复拉起）`);
        } else {
            task = fn();
            this.inflight.set(name, task);
            const clear = () => {
                if (this.inflight.get(name) === task) this.inflight.delete(name);
            };
            task.then(clear, clear);
        }

        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
            const result = await Promise.race([
                task,
                new Promise<never>((_, reject) => {
                    timer = setTimeout(() => reject(new Error(`采集超时 ${timeoutMs}ms`)), timeoutMs);
                }),
            ]);
            const cost = Date.now() - started;
            this.lastGood.set(name, result);
            this.warned.delete(name);
            if (cost >= SLOW_COLLECT_MS) {
                this.logger.warn(`[${name}] 采集耗时 ${cost}ms（阈值 ${SLOW_COLLECT_MS}ms）`);
            }
            return result;
        } catch (e: any) {
            const cached = this.lastGood.get(name);
            if (!this.warned.has(name)) {
                this.warned.add(name);
                this.logger.warn(
                    `[${name}] 采集失败：${e?.message || e}；${cached !== undefined ? '已回退到上一次成功值' : '本次使用空值'}`,
                );
            }
            return (cached !== undefined ? cached : fallback) as T;
        } finally {
            if (timer) clearTimeout(timer);
        }
    }

    /**
     * 获取系统平均负载。
     * Unix 使用 os.loadavg()；Windows 恒为 0，退化为 CPU 使用率的 EMA 近似。
     */
    private getLoadAverage(instantaneousPercent: number): [number, number, number] {
        if (process.platform !== 'win32') {
            const native = os.loadavg();
            return [native[0] ?? 0, native[1] ?? 0, native[2] ?? 0];
        }
        const now = Date.now();
        const current = Math.max(0, instantaneousPercent) / 100;
        if (!this.loadAvgFallback) {
            this.loadAvgFallback = {ts: now, avg1: current, avg5: current, avg15: current};
        } else {
            const dtMin = Math.max(0.001, (now - this.loadAvgFallback.ts) / 60000);
            const alpha = (minutes: number) => 1 - Math.exp(-dtMin / minutes);
            this.loadAvgFallback = {
                ts: now,
                avg1: this.loadAvgFallback.avg1 + (current - this.loadAvgFallback.avg1) * alpha(1),
                avg5: this.loadAvgFallback.avg5 + (current - this.loadAvgFallback.avg5) * alpha(5),
                avg15: this.loadAvgFallback.avg15 + (current - this.loadAvgFallback.avg15) * alpha(15),
            };
        }
        return [this.loadAvgFallback.avg1, this.loadAvgFallback.avg5, this.loadAvgFallback.avg15];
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
        const [loadAvg1, loadAvg5, loadAvg15] = this.getLoadAverage(load.currentLoad);
        return {
            load: load.currentLoad,
            loadPerCore: load.cpus.map((c: any) => c.load),
            loadUser: load.currentLoadUser,
            loadSystem: load.currentLoadSystem,
            loadIdle: load.currentLoadIdle,
            loadNice: load.currentLoadNice ?? 0,
            loadIrq: load.currentLoadIrq ?? 0,
            loadAvg1,
            loadAvg5,
            loadAvg15,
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
        const layout = await si.diskLayout();
        // 容器内 systeminformation 的批量 smartctl 可能因单块盘失败而整体丢失 SMART，
        // 这里逐盘容错补齐（仅 Linux，Windows/macOS 仍交给 systeminformation）。
        if (process.platform === 'linux') {
            await this.enrichSmartInfo(layout as any[]);
        }
        return {
            layout,
            block: await si.blockDevices()
        }
    }

    /** 逐盘调用 smartctl 补充 SMART 原始数据与状态 */
    private async enrichSmartInfo(layout: any[]): Promise<void> {
        await Promise.all(layout.map(async (disk) => {
            if (!disk || disk.smartData) return;
            const device = typeof disk.device === 'string' ? disk.device.trim() : '';
            if (!device.startsWith('/dev/')) return;
            try {
                const {stdout} = await execFileAsync('smartctl', ['-a', '-j', device], {
                    timeout: SMARTCTL_TIMEOUT_MS,
                    maxBuffer: 4 * 1024 * 1024,
                });
                this.applySmartData(disk, stdout);
            } catch (e: any) {
                // smartctl 在磁盘有告警、部分命令不支持时会返回非 0，但 stdout 仍是合法 JSON
                if (e?.stdout && this.applySmartData(disk, String(e.stdout))) return;
                if (!this.smartWarned) {
                    this.smartWarned = true;
                    const detail = String(e?.stderr || e?.message || e).trim().split('\n')[0];
                    this.logger.warn(`smartctl 读取 SMART 失败（容器内需允许访问宿主机块设备）: ${detail}`);
                }
            }
        }));
    }

    private applySmartData(disk: any, stdout: string): boolean {
        try {
            const smart = JSON.parse(stdout);
            if (!smart || typeof smart !== 'object') return false;
            disk.smartData = smart;
            if (smart.smart_status && typeof smart.smart_status.passed === 'boolean') {
                disk.smartStatus = smart.smart_status.passed ? 'Ok' : 'Predicted Failure';
            }
            if (typeof smart.temperature?.current === 'number') {
                disk.temperature = smart.temperature.current;
            }
            return true;
        } catch {
            return false;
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
        const fsSize = await this.collectFsSize();
        return {
            fsSize,
            ioReadSec: io?.rIO_sec ?? 0,
            ioWriteSec: io?.wIO_sec ?? 0,
            perDisk: await this.getPerDiskIO(),
        };
    }

    /**
     * 宿主机根目录在容器内的只读挂载点（compose: `- /:/host:ro,rslave`）。
     * 存在 `<root>/proc/1/mountinfo` 才认为可用；否则返回 null，回退到容器内 df。
     */
    private hostRootfs(): string | null {
        if (process.platform !== 'linux') return null;
        const root = process.env.AGENT_HOST_ROOTFS || '/host';
        return existsSync(path.join(root, 'proc', '1', 'mountinfo')) ? root : null;
    }

    /**
     * 采集挂载点容量，并为每条挂载解析所属物理磁盘。
     * 容器部署时优先读宿主机 mountinfo（容器内 df 看不到宿主机数据盘），
     * 并通过 sysfs 回溯 LVM / RAID 归属；否则退回 systeminformation 的 fsSize。
     */
    private async collectFsSize(): Promise<IDiskUsageInfo['fsSize']> {
        const hostRoot = this.hostRootfs();
        if (hostRoot) {
            try {
                const hostFs = await collectHostFsSize(hostRoot);
                if (hostFs && hostFs.length > 0) {
                    if (!this.hostFsLogged) {
                        this.hostFsLogged = true;
                        this.logger.log(`已启用宿主机挂载点采集（${hostRoot}），共 ${hostFs.length} 个挂载点`);
                        this.logger.log(`  sysfs 根：${resolveSysBases(hostRoot).join(', ') || '无（将按设备命名规则兜底）'}`);
                        // 归属解析结果只在首次打印，便于排查「某块盘显示未关联」
                        for (const f of hostFs) {
                            const disks = f.disks?.length ? f.disks.join(',') : '未解析';
                            this.logger.log(
                                `  挂载 ${f.mount} ← ${f.fs}（dev=${f.devNumber ?? '-'} kernel=${f.kernel ?? '-'}）→ 磁盘 ${disks}`,
                            );
                        }
                    }
                    return hostFs;
                }
            } catch (e: any) {
                if (!this.hostFsWarned) {
                    this.hostFsWarned = true;
                    this.logger.warn(`宿主机挂载点采集失败，回退到容器内 df：${e?.message || e}`);
                }
            }
        }

        const local = await si.fsSize();
        const isLinux = process.platform === 'linux';
        return local.map((f: any) => ({
            fs: f.fs,
            type: f.type,
            mount: f.mount,
            size: f.size,
            used: f.used,
            available: f.available,
            use: f.use,
            disks: isLinux ? resolveDisksOfDevice(f.fs) : [],
        }));
    }

    /**
     * 采集各物理磁盘实时 IO 速率（仅 Linux：解析 /proc/diskstats 扇区增量）。
     * 其他平台 systeminformation 只能拿到整体聚合值，返回空数组由前端回退展示。
     */
    private async getPerDiskIO(): Promise<{ device: string; readRate: number; writeRate: number }[]> {
        if (process.platform !== 'linux') return [];
        try {
            const text = await readFile('/proc/diskstats', 'utf8');
            const now = Date.now();
            const stats: Record<string, { r: number; w: number }> = {};
            for (const line of text.split('\n')) {
                const f = line.trim().split(/\s+/);
                if (f.length < 10) continue;
                const name = f[2];
                // 仅统计整块设备，排除分区（如 sda1 / nvme0n1p1）
                if (!/^(sd[a-z]+|hd[a-z]+|vd[a-z]+|xvd[a-z]+|nvme\d+n\d+|mmcblk\d+)$/.test(name)) continue;
                stats[name] = {r: Number(f[5]) || 0, w: Number(f[9]) || 0};
            }
            const prev = this.lastDiskStat;
            this.lastDiskStat = {ts: now, stats};
            const seconds = prev ? (now - prev.ts) / 1000 : 0;
            return Object.entries(stats).map(([name, cur]) => {
                const before = prev?.stats[name];
                // /proc/diskstats 扇区固定按 512 字节计
                return {
                    device: name,
                    readRate: before && seconds > 0 ? Math.max(0, ((cur.r - before.r) * 512) / seconds) : 0,
                    writeRate: before && seconds > 0 ? Math.max(0, ((cur.w - before.w) * 512) / seconds) : 0,
                };
            });
        } catch {
            return [];
        }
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

    /**
     * 一次性采集完整监控快照（agent 主动上报）。
     * 主指标每项带独立超时与兜底；docker 数据由 DockerService 后台采集，
     * 这里只读取最近一次结果，不会因为 docker 接口变慢而拖长上报周期。
     */
    async collectSnapshot(): Promise<IMonitorSnapshot> {
        const [cpu, mem, disk, network, time] = await Promise.all([
            this.guard('cpu', () => this.getCpuUsageInfo(), EMPTY_CPU),
            this.guard('mem', () => this.getMemUsageInfo(), EMPTY_MEM),
            this.guard('disk', () => this.getDiskUsageInfo(), EMPTY_DISK),
            this.guard('network', () => this.getNetworkUsageInfo(), [] as INetworkUsageInfo[]),
            this.guard('time', async () => si.time(), {uptime: os.uptime()} as any),
        ]);

        const snapshot: IMonitorSnapshot = {
            ts: Date.now(),
            uptime: time?.uptime ?? 0,
            cpu,
            mem,
            disk,
            network,
        };

        // docker 可选采集：直接使用后台刷新的缓存结果（docker 服务异常时也不影响上报）
        const docker = this.dockerService?.getDockerSnapshot?.();
        if (docker.docker) {
            snapshot.docker = docker.docker;
            if (docker.docker.enabled && docker.docker.connected) {
                snapshot.containers = docker.containers ?? [];
            }
        }

        return snapshot;
    }

    /** 采集静态硬件信息（变化极小，agent 上送时附带；含采集完成时间） */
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
        return {os, cpu, mem, disk, hardware, network, gpus, collectedAt: Date.now()};
    }

    /** 最近一次已采集的静态信息（不触发采集，可能尚未采集过） */
    getCachedStaticInfo(): IStaticInfo | null {
        return this.staticInfoCache;
    }

    /**
     * 获取静态信息（含 SMART），供周期上报使用。
     * 1. 注册成功后首次调用会等待采集完成（保证首次上报就带上 SMART）；
     * 2. 之后 30 分钟内直接复用缓存；
     * 3. 缓存过期时后台重新采集、立即返回旧值，避免 SMART 的慢采集拖长实时快照周期。
     */
    async ensureStaticInfo(): Promise<IStaticInfo | null> {
        const expired = !this.staticInfoCache
            || Date.now() - this.staticInfoCollectedAt >= STATIC_INFO_TTL_MS;
        if (!expired) return this.staticInfoCache;
        // 自动采集刚失败过：退避期内继续使用旧值，不再反复拉起慢采集
        if (this.staticInfoFailedAt && Date.now() - this.staticInfoFailedAt < STATIC_INFO_RETRY_MS) {
            return this.staticInfoCache;
        }
        const task = this.startStaticInfoCollect();
        if (this.staticInfoCache) {
            void task.catch(() => undefined);
            return this.staticInfoCache;
        }
        return task;
    }

    /** 强制立即重新采集静态信息（含 SMART），供界面手动刷新 */
    async refreshStaticInfo(): Promise<IStaticInfo> {
        this.staticInfoFailedAt = 0;
        return this.startStaticInfoCollect();
    }

    /** 启动一次静态信息采集（并发去重），成功后更新缓存与采集时间 */
    private startStaticInfoCollect(): Promise<IStaticInfo> {
        if (this.staticInfoInflight) return this.staticInfoInflight;
        const started = Date.now();
        const task = (async () => {
            const info = await this.collectStaticInfo();
            this.staticInfoCache = info;
            this.staticInfoCollectedAt = info.collectedAt ?? Date.now();
            this.staticInfoFailedAt = 0;
            this.logger.log(
                `静态信息（含 SMART）采集完成，耗时 ${Date.now() - started}ms，${STATIC_INFO_TTL_MS / 60000} 分钟后自动刷新`,
            );
            return info;
        })();
        this.staticInfoInflight = task;
        const clear = () => {
            if (this.staticInfoInflight === task) this.staticInfoInflight = null;
        };
        task.then(clear, (e: any) => {
            clear();
            this.staticInfoFailedAt = Date.now();
            this.logger.warn(`静态信息（含 SMART）采集失败：${e?.message || e}`);
        });
        return task;
    }
}
