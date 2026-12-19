/**
 * 监控指标相关的共享类型定义。
 * 供 agent（采集上报）、manager（存储聚合）、app（展示）三端共用。
 */
import type {
    IHardwareGeneralInfo,
    ICpuGeneralInfo,
    IDiskGeneralInfo,
    IMemGeneralInfo,
    INetworkGeneralInfo,
    IGpuDynamicInfo,
    IOSGeneralInfo,
} from "../entity/index.js";

/** 采样频率（秒） */
export type SampleIntervalSec = 2 | 3 | 5 | 10 | 15 | 30 | 60;

/** 采样粒度类型：second=2 秒级原始采样 / minute=1 分钟聚合 / threeMinute=3 分钟聚合 */
export type SampleGranularity = 'second' | 'minute' | 'threeMinute';

/** 单个采样数据点 */
export interface SamplePoint {
    /** 采样时间戳（毫秒） */
    ts: number;
    /** 数值 */
    value: number;
}

/** CPU 实时动态信息（补充 CPU 使用率） */
export interface ICpuUsageInfo {
    /** 整体 CPU 使用率（%） */
    load: number;
    /** 每个核心的使用率（%） */
    loadPerCore: number[];
    /** 用户态 / 系统态 / 空闲 / 中断占用（%） */
    loadUser: number;
    loadSystem: number;
    loadIdle: number;
    loadNice: number;
    loadIrq: number;
    /** 系统平均负载：1 分钟（Windows 无原生 loadavg 时为 CPU 使用率近似值） */
    loadAvg1?: number;
    /** 系统平均负载：5 分钟 */
    loadAvg5?: number;
    /** 系统平均负载：15 分钟 */
    loadAvg15?: number;
    /** 当前频率（GHz） */
    currentSpeed: number;
    /** 温度（℃） */
    temperature: number;
}

/** 内存实时动态信息（补充使用率） */
export interface IMemUsageInfo {
    total: number;
    used: number;
    free: number;
    available: number;
    /** 使用率（%） */
    usagePercent: number;
    /** 活跃内存（真正被进程占用） */
    active: number;
    /** 缓存/缓冲内存（buffers + cached，可回收） */
    buffcache: number;
    /** 缓存内存 */
    cached: number;
    /** 缓冲区内存 */
    buffers: number;
    /** 可回收内存 */
    reclaimable: number;
    swapTotal: number;
    swapUsed: number;
    /** 交换分区使用率（%） */
    swapUsagePercent: number;
}

/** 磁盘实时动态信息（补充使用率与读写速率） */
export interface IDiskUsageInfo {
    /** 文件系统挂载使用情况 */
    fsSize: {
        fs: string;
        type: string;
        mount: string;
        size: number;
        used: number;
        available: number;
        /** 使用率（%） */
        use: number;
        /**
         * 该挂载点所属的物理磁盘设备路径（如 /dev/sdb）。
         * 由 agent 通过 sysfs 解析，LVM / RAID 等跨多盘时会有多个；
         * 旧版 agent 不上送该字段，前端回退到设备名匹配。
         */
        disks?: string[];
    }[];
    /** 磁盘整体 IO 速率（字节/秒） */
    ioReadSec: number;
    ioWriteSec: number;
    /** 各物理磁盘 IO 速率（字节/秒，Linux 采集，其他平台为空） */
    perDisk?: {
        device: string;
        readRate: number;
        writeRate: number;
    }[];
}

/** 网络实时动态信息（补充收发速率） */
export interface INetworkUsageInfo {
    iface: string;
    operstate: string;
    /** 接收速率（字节/秒） */
    rxSec: number;
    /** 发送速率（字节/秒） */
    txSec: number;
    /** 累计接收（字节） */
    rxBytes: number;
    /** 累计发送（字节） */
    txBytes: number;
}

/** Docker 服务信息 */
export interface IDockerServiceInfo {
    /** 是否启用 docker 监控 */
    enabled: boolean;
    /** 是否已安装 docker */
    installed: boolean;
    /** 连接方式：socket / http */
    connectionType: 'socket' | 'http';
    /** 连接地址（socket 路径或 http url） */
    endpoint: string;
    /** 是否连接成功 */
    connected: boolean;
    /** 失败原因（连接失败时） */
    error?: string;
    /** 概览统计 */
    stats: {
        containers: number;
        containersRunning: number;
        containersPaused: number;
        containersStopped: number;
        images: number;
        /** docker 版本 */
        version: string;
    };
}

/** 单个容器信息 */
export interface IDockerContainerInfo {
    id: string;
    name: string;
    image: string;
    /** 状态：running / paused / stopped 等 */
    state: string;
    status: string;
    /** 创建时间 */
    created: number;
    /** 端口映射 */
    ports: { privatePort: number; publicPort?: number; type: string }[];
    /** 资源使用（实时） */
    usage?: {
        cpuPercent: number;
        memUsage: number;
        memLimit: number;
        memPercent: number;
        /** 网络接收速率（字节/秒） */
        netRx: number;
        /** 网络发送速率（字节/秒） */
        netTx: number;
        /** 网络累计接收字节数（容器启动以来，旧版 agent 不上送） */
        netRxTotal?: number;
        /** 网络累计发送字节数（容器启动以来，旧版 agent 不上送） */
        netTxTotal?: number;
        /** 块设备累计读取字节数 */
        blockRead: number;
        /** 块设备累计写入字节数 */
        blockWrite: number;
        pids: number;
    };
}

/** 一次完整采集的监控快照（agent 上报给 manager 的载荷） */
export interface IMonitorSnapshot {
    agentId?: number;
    ts: number;
    /** 系统已运行时长（秒） */
    uptime?: number;
    cpu: ICpuUsageInfo;
    mem: IMemUsageInfo;
    disk: IDiskUsageInfo;
    network: INetworkUsageInfo[];
    docker?: IDockerServiceInfo;
    containers?: IDockerContainerInfo[];
}

/** 静态硬件信息（变化极小，agent 上送时附带） */
export interface IStaticInfo {
    os: IOSGeneralInfo;
    cpu: ICpuGeneralInfo;
    mem: IMemGeneralInfo[];
    disk: IDiskGeneralInfo;
    hardware: IHardwareGeneralInfo;
    /** 网络接口静态信息（可选，旧版 agent 不上送该字段） */
    network?: INetworkGeneralInfo[];
    /** 显卡信息（可选，旧版 agent 不上送该字段） */
    gpus?: IGpuDynamicInfo[];
    /** 本次静态信息（含 SMART）采集完成时间，毫秒时间戳；旧版 agent 无此字段 */
    collectedAt?: number;
}

/**
 * 历史曲线系列名称契约。
 * manager 的 queryHistory 输出与 app 的实时点拼接共用同一套名称，
 * 避免两端各自写死中文名导致曲线对不上。
 */
export const SeriesName = {
    cpu: {
        load: '整体使用率',
        user: '用户态',
        system: '系统态',
        idle: '空闲',
        nice: 'Nice',
        irq: '中断',
        temperature: '温度',
        loadAvg1: '1 分钟负载',
        loadAvg5: '5 分钟负载',
        loadAvg15: '15 分钟负载',
        core: (i: number) => `核心${i}`,
    },
    mem: {
        usagePercent: '内存使用率',
        swapPercent: '交换分区使用率',
        active: '活跃',
        buffcache: '缓存',
        available: '可用',
        swapUsed: 'Swap 使用',
    },
    disk: {
        fs: (mount: string) => `磁盘 ${mount}`,
        readRate: '读速率(MB/s)',
        writeRate: '写速率(MB/s)',
        perDiskRead: (device: string) => `${device} 读取`,
        perDiskWrite: (device: string) => `${device} 写入`,
    },
    net: {
        rx: (iface: string) => `${iface} 接收`,
        tx: (iface: string) => `${iface} 发送`,
    },
    docker: {
        containers: '容器总数',
        running: '运行中',
    },
} as const;

/** agent 主动上送给 manager 的完整载荷 */
export interface IAgentReport {
    /** @deprecated 已改为通过 x-agent-token 识别 agent，保留仅为兼容 */
    agentKey?: string;
    snapshot: IMonitorSnapshot;
    /** 静态信息（含 SMART）：首次采集完成前可能缺省 */
    staticInfo?: IStaticInfo;
}

/** manager 缓存的最新快照（前端实时展示用） */
export interface ILatestSnapshot {
    agentId: number;
    /** 快照时间戳（毫秒） */
    ts: number;
    /** 是否已过期（超过有效时间） */
    stale: boolean;
    snapshot: IMonitorSnapshot;
    staticInfo: IStaticInfo;
}

/** 历史监控数据查询参数 */
export interface IHistoryQuery {
    agentId: number;
    /** 指标类别 */
    metric: MetricType;
    /** 起始时间戳（毫秒） */
    start: number;
    /** 结束时间戳（毫秒） */
    end: number;
}

/** 指标类别 */
export type MetricType =
    | 'cpu'
    | 'mem'
    | 'disk'
    | 'net'
    | 'docker';

/** 历史查询结果 */
export interface IHistoryResult {
    metric: MetricType;
    /** 采样粒度 */
    granularity: SampleGranularity;
    /** 采样间隔（毫秒） */
    intervalMs: number;
    /** 数据序列（每个指标可能有多条曲线，如每个核心、每个网卡） */
    series: {
        /** 曲线名称（如 "eth0"、"core0"、"整体"） */
        name: string;
        points: SamplePoint[];
    }[];
}

/** 文件系统条目 */
export interface IFileEntry {
    name: string;
    path: string;
    /** 是否为目录 */
    isDirectory: boolean;
    /** 文件大小（字节） */
    size: number;
    /** 修改时间戳（毫秒） */
    modified: number;
}

/** 文件列表结果 */
export interface IFileListResult {
    /** 当前目录 */
    path: string;
    /** 父目录 */
    parent: string | null;
    entries: IFileEntry[];
}

/** 文件操作请求参数 */
export interface IFileOperationRequest {
    /** 操作类型 */
    op: 'delete' | 'move' | 'copy' | 'mkdir';
    /** 源路径 */
    source: string;
    /** 目标路径（move/copy 时） */
    target?: string;
}

/** 文件操作结果 */
export interface IFileOperationResult {
    success: boolean;
    message: string;
}
