/**
 * 物理磁盘 -> 它自己的挂载点归属判定。
 *
 * 背景：每个硬盘卡片上的「容量使用率」曲线必须只画这块盘自己的分区，
 * 不能回退成「系统全部挂载点」（否则每块盘画出来的都是同一批曲线）。
 *
 * 数据来源有两路，互补使用：
 * 1. 实时 fsSize（agent 用 df 采集）：`fs` 字段就是来源设备（/dev/sda1、/dev/nvme0n1p1）。
 *    容器内部署时 df 仍会给出宿主机块设备，是最可靠的一路。
 * 2. 静态 blockDevices（agent 用 lsblk / WMI 采集）：块设备 -> 挂载点。
 *    Windows 上 fsSize 的 fs 只有盘符（C:），只能靠这一路关联到物理盘。
 *
 * 本模块不依赖 React / RN，可直接转译做单元测试。
 */

/** 实时文件系统条目（IDiskUsageInfo.fsSize 的最小子集） */
export interface FsEntryLike {
    /** 来源设备，如 /dev/sda1；Windows 为盘符 C: */
    fs?: string | null;
    /** 挂载点 */
    mount?: string | null;
}

/** 静态块设备条目（IStaticInfo.disk.block 的最小子集） */
export interface BlockEntryLike {
    /** 块设备名，如 sda1 / C: */
    name?: string | null;
    /** 所属物理盘设备路径，Linux 由 systeminformation 回填为 /dev/sda */
    device?: string | null;
    /** 挂载点 */
    mount?: string | null;
}

/**
 * 取设备名最后一段：/dev/sda1 -> sda1，/dev/mapper/vg-lv -> vg-lv，
 * \\.\PHYSICALDRIVE0 -> PHYSICALDRIVE0。
 */
export function deviceBaseName(p?: string | null): string {
    if (!p) return '';
    const parts = String(p).replace(/\\/g, '/').trim().split('/').filter(Boolean);
    return parts.length ? parts[parts.length - 1] : '';
}

/**
 * 判断设备名 dev 是否属于物理盘 base（自身或它的分区）。
 *
 * 分区命名规则：
 * - 盘名以字母结尾（sda / vdb / xvda）：分区直接接数字 -> sda1
 * - 盘名以数字结尾（nvme0n1 / mmcblk0 / md0）：分区用 p 分隔 -> nvme0n1p1
 *   必须强制 p，否则 nvme0n1 会误吞另一块盘 nvme0n10。
 */
export function isPartitionOf(dev: string, base: string): boolean {
    if (!dev || !base) return false;
    if (dev === base) return true;
    const escaped = base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const separator = /\d$/.test(base) ? 'p' : '';
    return new RegExp(`^${escaped}${separator}\\d+$`).test(dev);
}

/**
 * 计算某块物理磁盘自己的挂载点列表（去重，保持发现顺序）。
 * 关联不到时返回空数组 —— 调用方必须据此显示空态，不能回退到全部挂载点。
 */
export function ownMountsOf(
    disk: {device?: string | null} | null | undefined,
    fsSize?: FsEntryLike[] | null,
    blocks?: BlockEntryLike[] | null,
): string[] {
    const base = deviceBaseName(disk?.device);
    if (!base) return [];
    const mounts = new Set<string>();

    for (const f of fsSize ?? []) {
        if (f?.mount && isPartitionOf(deviceBaseName(f.fs), base)) mounts.add(f.mount);
    }
    for (const b of blocks ?? []) {
        if (!b?.mount) continue;
        if (isPartitionOf(deviceBaseName(b.name), base) || isPartitionOf(deviceBaseName(b.device), base)) {
            mounts.add(b.mount);
        }
    }
    return Array.from(mounts);
}
