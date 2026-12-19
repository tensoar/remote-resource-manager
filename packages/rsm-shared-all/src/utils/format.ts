/**
 * 通用格式化工具：manager / agent / app 共用，避免各端重复实现。
 */

const KB = 1024;
const MB = KB * 1024;
const GB = MB * 1024;

/** 字节数 -> 可读文本（GB 小数位可调） */
export function formatBytes(bytes: number, gbDigits = 2): string {
    if (!Number.isFinite(bytes)) return '-';
    if (bytes >= GB) return `${(bytes / GB).toFixed(gbDigits)} GB`;
    if (bytes >= MB) return `${(bytes / MB).toFixed(1)} MB`;
    if (bytes >= KB) return `${(bytes / KB).toFixed(1)} KB`;
    return `${bytes.toFixed(0)} B`;
}

/** 字节速率（字节/秒）-> 可读文本 */
export function formatByteRate(bytesPerSec: number): string {
    if (!Number.isFinite(bytesPerSec)) return '-';
    // 超过 1G/s 时升到 GB/s，避免出现 "1024.0 MB/s" 这类读数
    if (bytesPerSec >= GB) return `${(bytesPerSec / GB).toFixed(2)} GB/s`;
    if (bytesPerSec >= MB) return `${(bytesPerSec / MB).toFixed(1)} MB/s`;
    if (bytesPerSec >= KB) return `${(bytesPerSec / KB).toFixed(1)} KB/s`;
    return `${bytesPerSec.toFixed(0)} B/s`;
}

/** 去掉多余的小数零，例如 "8.00" -> "8"、"2.50" -> "2.5" */
function trimZeros(text: string): string {
    return text.includes('.') ? text.replace(/\.?0+$/, '') : text;
}

/** MB 容量 -> 可读文本（达到 1G 时升到 GB，避免出现 "8192 MB" 这类读数） */
export function formatMegabytes(mb: number, gbDigits = 1): string {
    if (!Number.isFinite(mb)) return '-';
    if (mb >= 1024) return `${trimZeros((mb / 1024).toFixed(gbDigits))} GB`;
    return `${trimZeros(mb.toFixed(1))} MB`;
}

/** 链路速率（Mbps）-> 可读文本（达到 1G 时升到 Gbps，避免出现 "2500 Mbps"） */
export function formatLinkSpeed(mbps: number): string {
    if (!Number.isFinite(mbps)) return '-';
    if (mbps >= 1000) return `${trimZeros((mbps / 1000).toFixed(2))} Gbps`;
    return `${trimZeros(mbps.toFixed(1))} Mbps`;
}

/** 运行时长（秒）-> 中文可读文本 */
export function formatUptime(seconds?: number): string {
    if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return '-';
    const d = Math.floor(seconds / 86400);
    const h = Math.floor((seconds % 86400) / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    if (d > 0) return `${d} 天 ${h} 小时`;
    if (h > 0) return `${h} 小时 ${m} 分`;
    return `${m} 分`;
}

function pad2(n: number): string {
    return String(n).padStart(2, '0');
}

/** 时间戳 -> HH:mm:ss */
export function formatClockTime(ts: number): string {
    const d = new Date(ts);
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

/** 时间戳 -> MM-DD HH:mm */
export function formatDateTimeShort(ts: number): string {
    const d = new Date(ts);
    return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** 时间戳 -> YYYY-MM-DD HH:mm */
export function formatDateTime(ts: number): string {
    const d = new Date(ts);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}
