import {Injectable, Logger, OnModuleDestroy, OnModuleInit} from "@nestjs/common";
import {IDockerContainerInfo, IDockerServiceInfo} from "@rsm/shared-all";
import config from "../config/config.js";

/**
 * Docker 信息采集服务。
 * 通过 Unix Socket 或 HTTP 直接调用 Docker Engine API，
 * 避免额外依赖 dockerode 等原生库（跨平台更稳）。
 *
 * 采集策略：
 * - 后台定时刷新（默认 5 秒一轮），与 agent 的上报周期完全解耦；
 * - 快照只读取最近一次采集结果，任何 docker 接口变慢都不会拖慢/阻塞上报；
 * - 失败时保留上一次成功数据，错误日志按 30 秒窗口去重，避免刷屏。
 */
/** 后台刷新间隔（毫秒）；单轮耗时超过该值时，结束后立即排下一轮 */
const REFRESH_INTERVAL_MS = 5000;
/** /version 超时（毫秒） */
const VERSION_TIMEOUT_MS = 5000;
/** 容器列表超时（毫秒） */
const CONTAINERS_LIST_TIMEOUT_MS = 8000;
/** 容器 stats 并发度：stats 接口单次要采样约 1 秒，串行会随容器数线性放大 */
const STATS_CONCURRENCY = 8;
/** 单个容器 stats 的超时上限（毫秒） */
const STATS_TIMEOUT_MS = 3000;
/** 容器启动/停止/重启超时（毫秒）：stop 默认最多等待 10 秒优雅退出 */
const CONTAINER_ACTION_TIMEOUT_MS = 20_000;
/** 容器 inspect 超时（毫秒） */
const INSPECT_TIMEOUT_MS = 15_000;
/** 容器 stats 总预算（毫秒）：后台执行，超预算的容器本只返回基本信息 */
const CONTAINERS_BUDGET_MS = 10_000;
/** 镜像数量刷新间隔（毫秒）：镜像数变化慢，且 /info 在大规模环境可能很慢 */
const IMAGES_REFRESH_MS = 5 * 60 * 1000;
/** 镜像数量采集超时（毫秒）：纯后台任务，允许较长时间 */
const IMAGES_TIMEOUT_MS = 60_000;
/** 相同错误日志的去重窗口（毫秒） */
const WARN_DEDUPE_MS = 30_000;

/**
 * 限并发执行，返回与输入等长的结果数组。
 * 用于容器 stats：既要并发提速，又不能一次性打爆 docker daemon。
 */
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
    const results: R[] = new Array(items.length);
    let cursor = 0;
    const workerCount = Math.max(1, Math.min(limit, items.length));
    const workers = Array.from({length: workerCount}, async () => {
        while (cursor < items.length) {
            const index = cursor++;
            results[index] = await fn(items[index], index);
        }
    });
    await Promise.all(workers);
    return results;
}

@Injectable()
export class DockerService implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger("DockerService");
    private timer?: ReturnType<typeof setTimeout>;
    private stopped = false;
    private refreshing = false;
    /** 最近一次采集结果：快照直接读取，不在上报路径上等待 docker */
    private serviceInfo: IDockerServiceInfo = this.buildBaseInfo();
    private containers: IDockerContainerInfo[] = [];
    /** 上一次容器列表原始数据，刷新 stats 时复用，避免重复请求 /containers/json */
    private rawContainers: any[] = [];
    /** 容器网络累计字节的上一轮采样，用于换算实时速率 */
    private readonly lastNetCounters = new Map<string, { ts: number; rx: number; tx: number }>();
    private imagesCount = 0;
    private lastImagesFetchAt = 0;
    private imagesFetching = false;
    private lastWarnAt = 0;
    private lastWarnMsg = "";

    private get enabled(): boolean {
        return config.docker?.enabled === true;
    }

    private get connectionType(): 'socket' | 'http' {
        return (config.docker?.connectionType === 'http') ? 'http' : 'socket';
    }

    private get endpoint(): string {
        return config.docker?.endpoint || '/var/run/docker.sock';
    }

    onModuleInit() {
        if (!this.enabled) return;
        this.schedule(0);
    }

    onModuleDestroy() {
        this.stopped = true;
        if (this.timer) clearTimeout(this.timer);
    }

    private schedule(delayMs: number) {
        if (this.stopped) return;
        this.timer = setTimeout(() => void this.refresh(), Math.max(0, delayMs));
    }

    private buildBaseInfo(): IDockerServiceInfo {
        return {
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
    }

    /** 后台刷新一轮 docker 数据（服务信息 + 容器 stats） */
    private async refresh() {
        if (this.stopped) return;
        if (this.refreshing) {
            this.schedule(REFRESH_INTERVAL_MS);
            return;
        }
        this.refreshing = true;
        const started = Date.now();
        try {
            await this.refreshServiceInfo();
            if (this.serviceInfo.enabled && this.serviceInfo.connected) {
                this.containers = await this.collectContainers(this.rawContainers, CONTAINERS_BUDGET_MS);
            } else {
                this.containers = [];
            }
            if (this.serviceInfo.connected) {
                this.maybeRefreshImagesCount();
            }
        } catch (e: any) {
            this.warn(`docker refresh failed: ${e?.message || e}`);
        } finally {
            this.refreshing = false;
            this.schedule(Math.max(200, REFRESH_INTERVAL_MS - (Date.now() - started)));
        }
    }

    /**
     * 刷新服务概览。
     * 使用 /version + /containers/json 这两个轻量接口，
     * 不调用 /info 与 /images/json（大规模环境下可能耗时数十秒）。
     */
    private async refreshServiceInfo() {
        const base = this.buildBaseInfo();
        try {
            const version = await this.dockerRequest('/version', VERSION_TIMEOUT_MS);
            base.installed = true;
            base.connected = true;
            base.stats.version = version?.Version || version?.ApiVersion || '';
            try {
                const list = await this.dockerRequest('/containers/json?all=true', CONTAINERS_LIST_TIMEOUT_MS);
                if (Array.isArray(list)) {
                    this.rawContainers = list;
                    base.stats.containers = list.length;
                    base.stats.containersRunning = list.filter((c: any) => c.State === 'running').length;
                    base.stats.containersPaused = list.filter((c: any) => c.State === 'paused').length;
                    base.stats.containersStopped = list.filter((c: any) => c.State === 'exited' || c.State === 'created' || c.State === 'dead').length;
                }
            } catch (e: any) {
                // 容器列表失败不影响连接判定，计数沿用上一轮（版本号使用本轮结果）
                this.warn(`docker containers list failed: ${e?.message || e}`);
                const prev = this.serviceInfo.stats;
                base.stats.containers = prev.containers;
                base.stats.containersRunning = prev.containersRunning;
                base.stats.containersPaused = prev.containersPaused;
                base.stats.containersStopped = prev.containersStopped;
            }
            base.stats.images = this.imagesCount;
        } catch (e: any) {
            // 本地没有安装/未启动 docker 属于正常状态：不发警告，只把状态上报给页面
            const absent = this.isDockerUnavailable(e);
            base.installed = !absent;
            base.connected = false;
            base.error = absent ? undefined : (e?.message || String(e));
            base.stats.images = this.imagesCount;
            if (!absent) {
                this.warn(`docker connect failed: ${base.error}`);
            }
        }

        if (this.serviceInfo.connected !== base.connected) {
            if (base.connected) {
                this.logger.log('docker connected');
            } else if (base.installed) {
                this.logger.warn(`docker disconnected: ${base.error || 'unknown reason'}`);
            }
            // docker 不存在/未启动时不输出任何日志
        }
        this.serviceInfo = base;
    }

    /** 本地 docker socket 不存在或守护进程未启动（属正常状态，不记日志） */
    private isDockerUnavailable(e: any): boolean {
        const code = String(e?.code || '').toUpperCase();
        if (code === 'ENOENT' || code === 'ECONNREFUSED' || code === 'EHOSTUNREACH' || code === 'ENOTFOUND') {
            return true;
        }
        const message = String(e?.message || '');
        return /ENOENT|ECONNREFUSED|no such file or directory|connect ECONNREFUSED/i.test(message);
    }

    /** 并发采集容器列表与 stats，超大容器数时按预算截断 */
    private async collectContainers(list: any[], budgetMs: number): Promise<IDockerContainerInfo[]> {
        // 清理已删除容器的网络计数缓存，避免长期运行内存增长
        const alive = new Set((Array.isArray(list) ? list : []).map((c: any) => c.Id));
        for (const id of this.lastNetCounters.keys()) {
            if (!alive.has(id)) this.lastNetCounters.delete(id);
        }
        if (!Array.isArray(list) || list.length === 0) return [];
        const deadline = Date.now() + budgetMs;
        const usages = await mapLimit(list, STATS_CONCURRENCY, async (c) => {
            if (c.State !== 'running') return undefined;
            const remain = deadline - Date.now();
            if (remain <= 0) return undefined;
            return this.getContainerStats(c.Id, Math.min(remain, STATS_TIMEOUT_MS));
        });
        return list.map((c, i) => {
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
            if (usages[i]) info.usage = usages[i];
            return info;
        });
    }

    /** 镜像数量：低频后台采集，失败静默重试，不影响其他 docker 数据 */
    private maybeRefreshImagesCount() {
        if (this.imagesFetching) return;
        if (Date.now() - this.lastImagesFetchAt < IMAGES_REFRESH_MS) return;
        this.imagesFetching = true;
        this.lastImagesFetchAt = Date.now();
        void (async () => {
            try {
                const info = await this.dockerRequest('/info', IMAGES_TIMEOUT_MS);
                const count = Number(info?.Images);
                if (Number.isFinite(count) && count >= 0) {
                    this.imagesCount = count;
                    this.serviceInfo = {
                        ...this.serviceInfo,
                        stats: {...this.serviceInfo.stats, images: count},
                    };
                }
            } catch {
                // 镜像数非关键指标，失败不告警，下个周期再试
            } finally {
                this.imagesFetching = false;
            }
        })();
    }

    /** 相同错误在窗口内只打印一次，避免 docker 异常时日志刷屏 */
    private warn(message: string) {
        const now = Date.now();
        if (message === this.lastWarnMsg && now - this.lastWarnAt < WARN_DEDUPE_MS) return;
        this.lastWarnMsg = message;
        this.lastWarnAt = now;
        this.logger.warn(message);
    }

    /**
     * 供监控快照使用：立即返回最近一次采集结果，永远不等待 docker 请求。
     */
    getDockerSnapshot(): {docker?: IDockerServiceInfo; containers?: IDockerContainerInfo[]} {
        if (!this.enabled) return {};
        return {
            docker: this.serviceInfo,
            containers: this.serviceInfo.connected ? this.containers : [],
        };
    }

    /** 供 agent HTTP 接口使用：返回最近一次采集结果 */
    async getDockerServiceInfo(): Promise<IDockerServiceInfo> {
        return this.serviceInfo;
    }

    /** 供 agent HTTP 接口使用：返回最近一次采集的容器列表 */
    async getContainers(): Promise<IDockerContainerInfo[]> {
        return this.containers;
    }

    /** 启动容器；成功后尽快刷新一轮，便于页面及时看到状态变化 */
    async startContainer(id: string): Promise<void> {
        await this.dockerRequest(`/containers/${encodeURIComponent(id)}/start`, CONTAINER_ACTION_TIMEOUT_MS, 'POST');
        this.refreshSoon();
    }

    /** 停止容器（docker 默认等待 10 秒优雅退出） */
    async stopContainer(id: string): Promise<void> {
        await this.dockerRequest(`/containers/${encodeURIComponent(id)}/stop`, CONTAINER_ACTION_TIMEOUT_MS, 'POST');
        this.refreshSoon();
    }

    /** 重启容器 */
    async restartContainer(id: string): Promise<void> {
        await this.dockerRequest(`/containers/${encodeURIComponent(id)}/restart`, CONTAINER_ACTION_TIMEOUT_MS, 'POST');
        this.refreshSoon();
    }

    /** 容器 inspect 原始信息（界面以 JSON 形式展示） */
    async inspectContainer(id: string): Promise<any> {
        return this.dockerRequest(`/containers/${encodeURIComponent(id)}/json`, INSPECT_TIMEOUT_MS);
    }

    /** 操作后立即排一轮刷新；正在刷新时交给当前轮次结束后自行调度 */
    private refreshSoon() {
        if (this.stopped || this.refreshing) return;
        if (this.timer) clearTimeout(this.timer);
        this.schedule(0);
    }

    private async getContainerStats(id: string, timeoutMs: number): Promise<IDockerContainerInfo['usage']> {
        try {
            const stats = await this.dockerRequest(`/containers/${id}/stats?stream=false`, timeoutMs);
            const cpuDelta = stats.cpu_stats.cpu_usage.total_usage - stats.precpu_stats.cpu_usage.total_usage;
            const sysDelta = stats.cpu_stats.system_cpu_usage - stats.precpu_stats.system_cpu_usage;
            const cpuCount = stats.cpu_stats.online_cpus || 1;
            const cpuPercent = sysDelta > 0 && cpuDelta > 0 ? (cpuDelta / sysDelta) * cpuCount * 100 : 0;

            const memUsage = stats.memory_stats.usage || 0;
            const memLimit = stats.memory_stats.limit || 0;
            const memPercent = memLimit > 0 ? (memUsage / memLimit) * 100 : 0;

            let rxTotal = 0, txTotal = 0;
            const networks = stats.networks || {};
            for (const key of Object.keys(networks)) {
                rxTotal += networks[key].rx_bytes || 0;
                txTotal += networks[key].tx_bytes || 0;
            }
            // docker 返回的是容器启动以来的累计字节，这里按两次采样换算成实时速率（字节/秒）
            const now = Date.now();
            const prev = this.lastNetCounters.get(id);
            this.lastNetCounters.set(id, {ts: now, rx: rxTotal, tx: txTotal});
            let netRx = 0, netTx = 0;
            if (prev) {
                const seconds = (now - prev.ts) / 1000;
                // 容器重启后累计值归零，本次增量按 0 处理
                if (seconds > 0) {
                    if (rxTotal >= prev.rx) netRx = (rxTotal - prev.rx) / seconds;
                    if (txTotal >= prev.tx) netTx = (txTotal - prev.tx) / seconds;
                }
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
                netRxTotal: rxTotal,
                netTxTotal: txTotal,
                blockRead,
                blockWrite,
                pids: stats.pids_stats?.current || 0,
            };
        } catch (e: any) {
            return undefined;
        }
    }

    /**
     * 通过 HTTP 方式调用 docker daemon 的 REST 接口。
     * socket 方式下 docker 提供 TCP 封装，我们统一走 http 客户端访问 unix socket。
     * 使用「总时长」硬超时：只靠 socket 空闲超时无法覆盖响应持续缓慢到达的情况。
     */
    private async dockerRequest(path: string, timeoutMs: number, method: 'GET' | 'POST' = 'GET'): Promise<any> {
        if (!this.enabled) {
            throw new Error("docker monitoring disabled");
        }
        const http = await import("node:http");
        return new Promise<any>((resolve, reject) => {
            let settled = false;
            let timer: ReturnType<typeof setTimeout> | undefined;
            const finish = (err: Error | null, data?: any) => {
                if (settled) return;
                settled = true;
                if (timer) clearTimeout(timer);
                if (err) reject(err);
                else resolve(data);
            };
            const options: any = {
                socketPath: this.connectionType === 'socket' ? this.endpoint : undefined,
                host: this.connectionType === 'http' ? this.parseHost(this.endpoint).host : undefined,
                port: this.connectionType === 'http' ? this.parseHost(this.endpoint).port : undefined,
                path,
                method,
            };
            const req = http.request(options, (res: any) => {
                let raw = '';
                res.on('data', (chunk: any) => (raw += chunk));
                res.on('end', () => {
                    if (res.statusCode && res.statusCode >= 400) {
                        // docker 的错误说明在响应体里，透出便于界面提示
                        let detail = '';
                        try {
                            detail = String(JSON.parse(raw)?.message || raw || '').trim();
                        } catch {
                            detail = raw.trim();
                        }
                        finish(new Error(`docker api ${path} returned ${res.statusCode}${detail ? `: ${detail}` : ''}`));
                        return;
                    }
                    // 启动/停止/重启成功时返回 204，没有响应体
                    if (!raw.trim()) {
                        finish(null, null);
                        return;
                    }
                    try {
                        finish(null, JSON.parse(raw));
                    } catch (e) {
                        finish(new Error(`failed to parse docker response: ${e}`));
                    }
                });
                res.on('error', (e: any) => finish(e));
            });
            req.on('error', (e: any) => finish(e));
            timer = setTimeout(() => {
                const err = new Error(`docker api timeout after ${timeoutMs}ms`);
                req.destroy(err);
                finish(err);
            }, timeoutMs);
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
}
