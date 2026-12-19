import {existsSync, readdirSync, readFileSync, realpathSync, statfsSync, statSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import path from 'node:path';

/**
 * 宿主机挂载点采集 + 「挂载点 -> 物理磁盘」归属解析。
 *
 * 背景：agent 以容器方式部署时，容器内的 `df` / `lsblk` 只能看到容器自己的挂载，
 * 宿主机数据盘（尤其是 LVM 逻辑卷、RAID）既不会出现在 fsSize 里，也无法从
 * `/dev/mapper/xxx` 这类设备名反推物理盘。
 *
 * 做法：
 * 1. 读取宿主机 mountinfo（`<hostRoot>/proc/1/mountinfo`），拿到真实挂载点与设备号；
 * 2. 用 `/sys/dev/block/<major>:<minor>` 把设备号解析成内核设备名（dm-0 / sdb1 …）；
 * 3. 沿 sysfs 向上回溯：dm/md 看 `slaves`，分区看父目录，直到整块物理盘；
 * 4. 对 `<hostRoot><mount>` 做 statfs 拿到容量与使用率。
 *
 * 纯函数（parseMountInfo / resolvePhysicalDisks）不依赖真实文件系统，便于单测。
 */

/** mountinfo 中的一条挂载记录 */
export interface HostMountEntry {
    /** 挂载点（已反转义 \040 等） */
    mount: string;
    fsType: string;
    /** 挂载来源设备，如 /dev/sdb1、/dev/mapper/vg-lv */
    source: string;
    /** 设备号 major:minor */
    devNumber: string;
}

/** 伪文件系统：不属于任何物理磁盘，直接跳过 */
const PSEUDO_FS = new Set([
    'proc', 'sysfs', 'devtmpfs', 'devpts', 'tmpfs', 'cgroup', 'cgroup2', 'securityfs',
    'pstore', 'bpf', 'tracefs', 'debugfs', 'hugetlbfs', 'mqueue', 'configfs', 'fusectl',
    'autofs', 'binfmt_misc', 'rpc_pipefs', 'nsfs', 'selinuxfs', 'efivarfs', 'ramfs',
    'rootfs', 'overlay', 'overlayfs', 'squashfs', 'swap', 'fuse.gvfsd-fuse', 'fuse',
]);

/** 这些目录下的挂载点一律跳过（都是伪文件系统或容器内部路径） */
const SKIP_MOUNT_PREFIXES = ['/proc', '/sys', '/dev', '/run'];

function unescapeMountField(value: string): string {
    return value
        .replace(/\\040/g, ' ')
        .replace(/\\011/g, '\t')
        .replace(/\\012/g, '\n')
        .replace(/\\134/g, '\\');
}

/**
 * 解析 /proc/<pid>/mountinfo。
 * 行格式：`id parent major:minor root mountPoint options [optional...] - fsType source superOptions`
 */
export function parseMountInfo(text: string): HostMountEntry[] {
    const entries: HostMountEntry[] = [];
    for (const raw of text.split('\n')) {
        const line = raw.trim();
        if (!line) continue;
        const sep = line.indexOf(' - ');
        if (sep < 0) continue;
        const left = line.slice(0, sep).split(' ');
        const right = line.slice(sep + 3).split(' ');
        if (left.length < 5 || right.length < 2) continue;
        entries.push({
            devNumber: left[2],
            mount: unescapeMountField(left[4]),
            fsType: right[0],
            source: unescapeMountField(right[1]),
        });
    }
    return entries;
}

/** sysfs 块设备拓扑的最小抽象，便于注入假数据做单测 */
export interface BlockTopology {
    /** /sys/class/block/<name> 是否存在 */
    exists(name: string): boolean;
    /** 是否为分区 */
    isPartition(name: string): boolean;
    /** 分区所属的父设备名（如 sda1 -> sda） */
    parentOf(name: string): string | null;
    /** dm / md 等的上层设备的下层从属设备名 */
    slavesOf(name: string): string[];
}

/**
 * 从内核设备名回溯到物理磁盘。
 * - dm-0（LVM）/ md0（RAID）：先看 slaves，递归到下层设备；
 * - sdb1：看父设备 sdb；
 * - 整盘：直接返回 /dev/<name>。
 * 跨多盘（RAID / 跨盘 LVM）时返回多个设备。
 */
export function resolvePhysicalDisks(kernelName: string, topo: BlockTopology, maxDepth = 8): string[] {
    const result = new Set<string>();
    const visited = new Set<string>();

    const walk = (name: string, depth: number): void => {
        if (!name || visited.has(name) || depth > maxDepth) return;
        visited.add(name);
        if (!topo.exists(name)) return;

        const slaves = topo.slavesOf(name);
        if (slaves.length > 0) {
            for (const s of slaves) walk(s, depth + 1);
            return;
        }
        if (topo.isPartition(name)) {
            const parent = topo.parentOf(name);
            if (parent) walk(parent, depth + 1);
            return;
        }
        result.add(`/dev/${name}`);
    };

    walk(kernelName, 0);
    return Array.from(result).sort();
}

/**
 * 候选的 sysfs 根（按优先级）：容器自身的 `/sys`，其次宿主机根下的 `<hostRoot>/sys`。
 * 只要里面有 `class/block`、`block` 或 `dev/block` 之一就算可用。
 */
function sysBases(hostRoot: string, sysRoot: string): string[] {
    const candidates = [sysRoot, path.join(hostRoot, 'sys')];
    const bases = candidates.filter(b =>
        existsSync(path.join(b, 'class', 'block')) ||
        existsSync(path.join(b, 'block')) ||
        existsSync(path.join(b, 'dev', 'block')),
    );
    return bases.length > 0 ? bases : [sysRoot];
}

/** 诊断用：当前实际可用的 sysfs 根（agent 启动时打印一次，便于定位归属解析失败） */
export function resolveSysBases(hostRoot: string, sysRoot = '/sys'): string[] {
    return sysBases(hostRoot, sysRoot);
}

/** 把 sysfs 根展开成实际的块设备目录：`/sys/class/block`（最全）与 `/sys/block`（整盘 + dm/md） */
function blockRootsOf(base: string): string[] {
    const roots: string[] = [];
    for (const sub of ['class/block', 'block']) {
        const p = path.join(base, sub);
        if (existsSync(p)) roots.push(p);
    }
    // 允许直接传入块设备目录（单测 / 特殊挂载）
    if (roots.length === 0) roots.push(base);
    return roots;
}

/** 判断一个目录是不是块设备目录：必须有 dev / partition / slaves 之一，避免把 /sys 顶层当块设备 */
function looksLikeBlockDevice(dir: string): boolean {
    return existsSync(path.join(dir, 'dev')) ||
        existsSync(path.join(dir, 'partition')) ||
        existsSync(path.join(dir, 'slaves'));
}

/**
 * 基于真实 sysfs 的拓扑实现。
 * 一次性扫描所有候选根并建好「设备名 -> 目录」「分区 -> 父盘」两张表，
 * 避免逐个设备反复 realpath（容器里 /sys/class/block 的软链可能解析失败）。
 */
export function createSysfsTopology(roots: string | string[] = '/sys'): BlockTopology {
    const bases = (Array.isArray(roots) ? roots : [roots]).filter(Boolean);
    const list: string[] = [];
    for (const base of bases) {
        for (const r of blockRootsOf(base)) if (!list.includes(r)) list.push(r);
    }

    const dirs = new Map<string, string>();
    const parents = new Map<string, string>();

    for (const root of list) {
        let names: string[] = [];
        try {
            names = readdirSync(root);
        } catch {
            continue;
        }
        for (const name of names) {
            const dir = path.join(root, name);
            try {
                if (!statSync(dir).isDirectory()) continue;
            } catch {
                continue;
            }
            const isDevice = looksLikeBlockDevice(dir);
            if (isDevice && !dirs.has(name)) dirs.set(name, dir);
            // 分区在 sysfs 里是整盘目录下的子目录：/sys/block/sda/sda1
            let subs: string[] = [];
            try {
                subs = readdirSync(dir);
            } catch {
                continue;
            }
            for (const sub of subs) {
                const subDir = path.join(dir, sub);
                try {
                    if (!statSync(subDir).isDirectory()) continue;
                } catch {
                    continue;
                }
                if (!existsSync(path.join(subDir, 'partition'))) continue;
                if (!dirs.has(sub)) dirs.set(sub, subDir);
                if (!parents.has(sub)) parents.set(sub, name);
            }
        }
    }

    return {
        exists: name => dirs.has(name),
        isPartition: name => {
            const dir = dirs.get(name);
            return !!dir && existsSync(path.join(dir, 'partition'));
        },
        parentOf: name => {
            const known = parents.get(name);
            if (known) return known;
            const dir = dirs.get(name);
            if (!dir) return null;
            try {
                // /sys/class/block/sda1 -> /sys/devices/.../block/sda/sda1
                const real = realpathSync(dir);
                const parent = path.basename(path.dirname(real));
                return parent && parent !== name ? parent : null;
            } catch {
                return null;
            }
        },
        slavesOf: name => {
            const dir = dirs.get(name);
            if (!dir) return [];
            try {
                return readdirSync(path.join(dir, 'slaves')).filter(Boolean);
            } catch {
                return [];
            }
        },
    };
}

/**
 * 按内核命名规则推断物理盘（**不依赖 sysfs**）。
 * sdc1 -> sdc、nvme0n1p1 -> nvme0n1、mmcblk0p1 -> mmcblk0。
 * dm-* / md* / loop* 这类必须靠 sysfs 的 slaves 回溯，推断不出来时返回 null。
 */
export function inferPhysicalDiskFromName(kernelName: string): string | null {
    if (!kernelName) return null;
    if (/^(dm-\d+|md\d+|loop\d+|ram\d+|sr\d+|fd\d+|zram\d+)$/.test(kernelName)) return null;
    if (/^(sd[a-z]+|hd[a-z]+|vd[a-z]+|xvd[a-z]+)$/.test(kernelName)) return kernelName;
    if (/^nvme\d+n\d+$/.test(kernelName)) return kernelName;
    if (/^mmcblk\d+$/.test(kernelName)) return kernelName;
    const sd = /^((?:sd|hd|vd|xvd)[a-z]+)\d+$/.exec(kernelName);
    if (sd) return sd[1];
    const nvme = /^(nvme\d+n\d+)p\d+$/.exec(kernelName);
    if (nvme) return nvme[1];
    const mmc = /^(mmcblk\d+)p\d+$/.exec(kernelName);
    if (mmc) return mmc[1];
    return null;
}

/**
 * 把挂载来源解析成内核块设备名。
 * 优先用 `/sys/dev/block/<major>:<minor>`（能处理 /dev/root、/dev/mapper/*、by-uuid 软链），
 * 失败时退回设备路径本身。
 */
export function kernelNameOf(source: string, devNumber: string, sysRoot: string | string[] = '/sys'): string | null {
    const bases = (Array.isArray(sysRoot) ? sysRoot : [sysRoot]).filter(Boolean);
    if (devNumber) {
        for (const base of bases) {
            try {
                const real = realpathSync(path.join(base, 'dev', 'block', devNumber));
                const name = path.basename(real);
                if (name) return name;
            } catch {
                // 该根下查不到，继续试下一个根
            }
        }
        // 设备号软链不可用时，直接按 major:minor 在块设备目录里找 dev 文件
        for (const base of bases) {
            for (const root of blockRootsOf(base)) {
                let names: string[] = [];
                try {
                    names = readdirSync(root);
                } catch {
                    continue;
                }
                for (const name of names) {
                    try {
                        const content = readFileSync(path.join(root, name, 'dev'), 'utf8').trim();
                        if (content === devNumber) return name;
                    } catch {
                        // 该设备没有 dev 文件，跳过
                    }
                }
                // 分区只出现在 <root>/<disk>/<part> 下
                for (const name of names) {
                    let subs: string[] = [];
                    try {
                        subs = readdirSync(path.join(root, name));
                    } catch {
                        continue;
                    }
                    for (const sub of subs) {
                        try {
                            const content = readFileSync(path.join(root, name, sub, 'dev'), 'utf8').trim();
                            if (content === devNumber) return sub;
                        } catch {
                            // ignore
                        }
                    }
                }
            }
        }
    }
    if (source && source.startsWith('/dev/')) {
        try {
            const name = path.basename(realpathSync(source));
            if (name) return name;
        } catch {
            const name = path.basename(source);
            if (name) return name;
        }
    }
    return null;
}

/** sysfs 回溯失败时，按命名规则兜底（至少保证普通分区能关联到物理盘） */
function resolveWithFallback(kernel: string, topo: BlockTopology): string[] {
    const disks = resolvePhysicalDisks(kernel, topo);
    if (disks.length > 0) return disks;
    const guess = inferPhysicalDiskFromName(kernel);
    return guess ? [`/dev/${guess}`] : [];
}

/** 解析某个设备路径（如 /dev/mapper/vg-lv）所属的物理磁盘 */
export function resolveDisksOfDevice(devicePath: string, sysRoot: string | string[] = '/sys'): string[] {
    const kernel = kernelNameOf(devicePath, '', sysRoot);
    if (!kernel) return [];
    return resolveWithFallback(kernel, createSysfsTopology(sysRoot));
}

/** 一条宿主机挂载的容量信息（结构与 IDiskUsageInfo.fsSize 对齐） */
export interface HostFsEntry {
    fs: string;
    type: string;
    mount: string;
    size: number;
    used: number;
    available: number;
    use: number;
    disks: string[];
    /** mountinfo 里的设备号 major:minor（诊断用） */
    devNumber?: string;
    /** 解析出的内核块设备名，如 sdc1 / dm-1（诊断用） */
    kernel?: string | null;
}

/**
 * 采集宿主机真实挂载点与容量。
 * `<hostRoot>` 是宿主机根目录在容器内的只读挂载点（compose 里 `- /:/host:ro,rslave`）。
 * 读不到 `<hostRoot>/proc/1/mountinfo` 时返回 null，调用方回退到容器内 df。
 */
export async function collectHostFsSize(hostRoot: string, sysRoot = '/sys'): Promise<HostFsEntry[] | null> {
    let text: string;
    try {
        text = await readFile(path.join(hostRoot, 'proc', '1', 'mountinfo'), 'utf8');
    } catch {
        return null;
    }

    const bases = sysBases(hostRoot, sysRoot);
    const topo = createSysfsTopology(bases);
    const seen = new Set<string>();
    const out: HostFsEntry[] = [];

    for (const e of parseMountInfo(text)) {
        if (PSEUDO_FS.has(e.fsType)) continue;
        if (SKIP_MOUNT_PREFIXES.some(p => e.mount === p || e.mount.startsWith(`${p}/`))) continue;
        if (seen.has(e.mount)) continue;

        // 解析不出内核设备名时**不能丢弃这条挂载**：容量仍然有效，
        // 前端会回退到按 fs 设备名匹配归属（否则数据盘会整体“未关联”）。
        const kernel = kernelNameOf(e.source, e.devNumber, bases);

        let st;
        try {
            st = statfsSync(path.join(hostRoot, e.mount));
        } catch {
            continue;
        }
        const size = st.blocks * st.bsize;
        const available = st.bavail * st.bsize;
        const used = (st.blocks - st.bfree) * st.bsize;
        if (!(size > 0)) continue;

        seen.add(e.mount);
        out.push({
            fs: e.source,
            type: e.fsType,
            mount: e.mount,
            size,
            used,
            available,
            // 与 systeminformation 的 df 口径一致：used / (used + available)
            use: Number(((used / (used + available)) * 100).toFixed(2)),
            disks: kernel ? resolveWithFallback(kernel, topo) : [],
            devNumber: e.devNumber,
            kernel,
        });
    }

    return out;
}
