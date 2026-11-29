import {Injectable, Logger} from "@nestjs/common";
import {IDockerContainerInfo, IDockerServiceInfo} from "@rsm/shared-all";
import config from "../config/config.js";

/**
 * Docker 信息采集服务。
 * 通过 Unix Socket 或 HTTP 直接调用 Docker Engine API，
 * 避免额外依赖 dockerode 等原生库（跨平台更稳）。
 */
@Injectable()
export class DockerService {
    private readonly logger = new Logger("DockerService");
    private cachedVersion: string = "";

    private get enabled(): boolean {
        return config.docker?.enabled === true;
    }

    private get connectionType(): 'socket' | 'http' {
        return (config.docker?.connectionType === 'http') ? 'http' : 'socket';
    }

    private get endpoint(): string {
        return config.docker?.endpoint || '/var/run/docker.sock';
    }

    /**
     * 通过 HTTP 方式调用 docker daemon 的 REST 接口。
     * socket 方式下 docker 提供 TCP 封装，我们统一走 http 客户端访问 unix socket。
     */
    private async dockerRequest(path: string): Promise<any> {
        if (!this.enabled) {
            throw new Error("docker monitoring disabled");
        }
        const http = await import("node:http");
        return new Promise<any>((resolve, reject) => {
            const options: any = {
                socketPath: this.connectionType === 'socket' ? this.endpoint : undefined,
                host: this.connectionType === 'http' ? this.parseHost(this.endpoint).host : undefined,
                port: this.connectionType === 'http' ? this.parseHost(this.endpoint).port : undefined,
                path,
                method: 'GET',
            };
            const req = http.request(options, (res: any) => {
                let raw = '';
                res.on('data', (chunk: any) => (raw += chunk));
                res.on('end', () => {
                    if (res.statusCode && res.statusCode >= 400) {
                        reject(new Error(`docker api ${path} returned ${res.statusCode}`));
                        return;
                    }
                    try {
                        resolve(JSON.parse(raw));
                    } catch (e) {
                        reject(new Error(`failed to parse docker response: ${e}`));
                    }
                });
            });
            req.on('error', reject);
            req.setTimeout(5000, () => {
                req.destroy(new Error('docker api timeout'));
            });
            req.end();
        });
    }

    private parseHost(url: string): { host: string; port: number } {
        try {
            const u = new URL(url);
            return {host: u.hostname, port: parseInt(u.port || '2375', 10)};
        } catch (e) {
            // 允许形如 host:port 的写法
            const [host, portStr] = url.split(':');
            return {host: host || '127.0.0.1', port: parseInt(portStr || '2375', 10)};
        }
    }

    /** 获取 docker 服务概览信息 */
    async getDockerServiceInfo(): Promise<IDockerServiceInfo> {
        const base: IDockerServiceInfo = {
            enabled: this.enabled,
            installed: false,
            connectionType: this.connectionType,
            endpoint: this.endpoint,
            connected: false,
            stats: {
                containers: 0,
                containersRunning: 0,
                containersPaused: 0,
                containersStopped: 0,
                images: 0,
                version: '',
            },
        };

        if (!this.enabled) {
            return base;
        }

        try {
            const version = await this.dockerRequest('/version');
            base.installed = true;
            base.connected = true;
            base.stats.version = version.Version || version.ApiVersion || '';
            this.cachedVersion = base.stats.version;

            // 容器列表（all=true 拿到所有状态的容器）
            const containers = await this.dockerRequest('/containers/json?all=true');
            if (Array.isArray(containers)) {
                base.stats.containers = containers.length;
                base.stats.containersRunning = containers.filter((c: any) => c.State === 'running').length;
                base.stats.containersPaused = containers.filter((c: any) => c.State === 'paused').length;
                base.stats.containersStopped = containers.filter((c: any) => c.State === 'exited' || c.State === 'created' || c.State === 'dead').length;
            }

            const images = await this.dockerRequest('/images/json');
            base.stats.images = Array.isArray(images) ? images.length : 0;
        } catch (e: any) {
            base.installed = true;
            base.connected = false;
            base.error = e?.message || String(e);
            this.logger.warn(`docker connect failed: ${base.error}`);
        }
        return base;
    }

    /** 获取所有容器信息（含资源使用） */
    async getContainers(): Promise<IDockerContainerInfo[]> {
        if (!this.enabled) {
            return [];
        }
        try {
            const containers = await this.dockerRequest('/containers/json?all=true');
            const result: IDockerContainerInfo[] = [];
            for (const c of containers || []) {
                const info: IDockerContainerInfo = {
                    id: c.Id || '',
                    name: (c.Names?.[0] || '').replace(/^\//, ''),
                    image: c.Image || '',
                    state: c.State || '',
                    status: c.Status || '',
                    created: c.Created ? Math.floor(c.Created * 1000) : 0,
                    ports: (c.Ports || []).map((p: any) => ({
                        privatePort: p.PrivatePort || 0,
                        publicPort: p.PublicPort,
                        type: p.Type || 'tcp',
                    })),
                };
                // 运行中的容器获取 stats
                if (c.State === 'running') {
                    info.usage = await this.getContainerStats(c.Id);
                }
                result.push(info);
            }
            return result;
        } catch (e: any) {
            this.logger.warn(`get containers failed: ${e?.message}`);
            return [];
        }
    }

    private async getContainerStats(id: string): Promise<IDockerContainerInfo['usage']> {
        try {
            const stats = await this.dockerRequest(`/containers/${id}/stats?stream=false`);
            const cpuDelta = stats.cpu_stats.cpu_usage.total_usage - stats.precpu_stats.cpu_usage.total_usage;
            const sysDelta = stats.cpu_stats.system_cpu_usage - stats.precpu_stats.system_cpu_usage;
            const cpuCount = stats.cpu_stats.online_cpus || 1;
            const cpuPercent = sysDelta > 0 && cpuDelta > 0 ? (cpuDelta / sysDelta) * cpuCount * 100 : 0;

            const memUsage = stats.memory_stats.usage || 0;
            const memLimit = stats.memory_stats.limit || 0;
            const memPercent = memLimit > 0 ? (memUsage / memLimit) * 100 : 0;

            let netRx = 0, netTx = 0;
            const networks = stats.networks || {};
            for (const key of Object.keys(networks)) {
                netRx += networks[key].rx_bytes || 0;
                netTx += networks[key].tx_bytes || 0;
            }

            let blockRead = 0, blockWrite = 0;
            const blkio = stats.blkio_stats?.io_service_bytes_recursive || [];
            for (const b of blkio) {
                if (b.op === 'Read') blockRead += b.value;
                if (b.op === 'Write') blockWrite += b.value;
            }

            return {
                cpuPercent,
                memUsage,
                memLimit,
                memPercent,
                netRx,
                netTx,
                blockRead,
                blockWrite,
                pids: stats.pids_stats?.current || 0,
            };
        } catch (e: any) {
            return undefined;
        }
    }
}
