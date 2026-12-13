import {Platform} from "react-native";
import * as FS from "expo-file-system/legacy";
import type {IFileEntry} from "@rsm/shared-all";
import {AuthStorage} from "./AuthStorage";
import {RestHub} from "./RestHub";
import {normalizeDavPath as normalizePath, parseMultiStatus} from "@/util/webdavXml";
import {translateRuntime as T} from "@/i18n";

/**
 * 文件管理 WebDAV 客户端。
 * 路径约定：UI 中使用别名路径（如 /Pictures/xxx），请求时映射到
 *   {manager}/agent/webdav/{aliasPath}
 * manager 网关会校验登录用户并把 Authorization 替换为该 agent 的 WebDAV Basic 凭据，
 * 因此这里只携带管理端 JWT 与 agentId。
 */

const DAV_ROOT = "/agent/webdav";

export interface WebdavListResult {
    ok: boolean;
    entries?: IFileEntry[];
    path?: string;
    parent?: string | null;
    msg?: string;
}

export interface WebdavResult<T = undefined> {
    ok: boolean;
    data?: T;
    msg?: string;
}

/** 逐段编码，保留中文/空格等字符的合法转义 */
function encodeDavPath(path: string): string {
    return normalizePath(path)
        .split("/")
        .map(seg => (seg ? encodeURIComponent(seg) : ""))
        .join("/");
}

function joinPath(dir: string, name: string): string {
    return normalizePath(`${normalizePath(dir)}/${name}`);
}

function davUrl(path: string): string {
    return `${RestHub.getBaseURL()}${DAV_ROOT}${encodeDavPath(path)}`;
}

function davHeaders(agentId: number, extra?: Record<string, string>): Record<string, string> {
    const token = AuthStorage.getToken();
    return {
        ...(token ? {Authorization: `Bearer ${token}`} : {}),
        "rsm-agent-id": String(agentId),
        ...(extra || {}),
    };
}

function statusMessage(status: number): string {
    switch (status) {
        case 400: return T("请求参数无效");
        case 401: return T("WebDAV 认证失败，请检查该客户端的 WebDAV 用户名/密码配置");
        case 403: return T("没有权限执行该操作");
        case 404: return T("文件或目录不存在");
        case 405: return T("WebDAV 服务不支持该操作");
        case 409: return T("目标已存在或父目录不存在");
        case 412: return T("目标已存在，未执行覆盖");
        case 423: return T("文件已被锁定");
        case 424: return T("该客户端未配置 WebDAV 凭据，请先在设置中填写 WebDAV 用户名和密码");
        case 502: return T("无法连接到该客户端，请检查客户端是否在线");
        case 507: return T("存储空间不足");
        default: return T("WebDAV 请求失败 (HTTP {status})", {status});
    }
}

function parentOf(path: string): string | null {
    const normalized = normalizePath(path);
    if (normalized === "/") return null;
    const parts = normalized.split("/").filter(Boolean);
    if (parts.length <= 1) return "/";
    return "/" + parts.slice(0, -1).join("/");
}

/** 列出目录（Depth: 1） */
export async function listDir(agentId: number, path: string): Promise<WebdavListResult> {
    const normalized = normalizePath(path);
    const target = davUrl(normalized);
    // 集合请求带结尾斜杠，避免 WebDAV 服务返回 301 跳转
    const requestUrl = normalized === "/" ? target : `${target}/`;
    try {
        const res = await fetch(requestUrl, {
            method: "PROPFIND",
            headers: davHeaders(agentId, {Depth: "1"}),
        });
        if (res.status !== 207 && !res.ok) {
            return {ok: false, msg: statusMessage(res.status)};
        }
        const xml = await res.text();
        return {
            ok: true,
            entries: parseMultiStatus(xml, normalized),
            path: normalized,
            parent: parentOf(normalized),
        };
    } catch (e: any) {
        return {ok: false, msg: e?.message || T("WebDAV 目录读取失败")};
    }
}

/** 新建目录 */
export async function makeDir(agentId: number, path: string): Promise<WebdavResult> {
    try {
        const res = await fetch(davUrl(path), {
            method: "MKCOL",
            headers: davHeaders(agentId),
        });
        if (res.ok) return {ok: true};
        return {ok: false, msg: statusMessage(res.status)};
    } catch (e: any) {
        return {ok: false, msg: e?.message || T("创建目录失败")};
    }
}

/** 删除文件或目录（目录递归删除） */
export async function removeEntry(agentId: number, path: string): Promise<WebdavResult> {
    try {
        const res = await fetch(davUrl(path), {
            method: "DELETE",
            headers: davHeaders(agentId),
        });
        if (res.ok) return {ok: true};
        return {ok: false, msg: statusMessage(res.status)};
    } catch (e: any) {
        return {ok: false, msg: e?.message || T("删除失败")};
    }
}

/** 重命名 / 移动 */
export async function moveEntry(agentId: number, from: string, to: string): Promise<WebdavResult> {
    try {
        const destination = `${RestHub.getBaseURL()}${DAV_ROOT}${encodeDavPath(to)}`;
        const res = await fetch(davUrl(from), {
            method: "MOVE",
            headers: davHeaders(agentId, {
                Destination: destination,
                Overwrite: "F",
            }),
        });
        if (res.ok) return {ok: true};
        return {ok: false, msg: statusMessage(res.status)};
    } catch (e: any) {
        return {ok: false, msg: e?.message || T("重命名失败")};
    }
}

/** 读取文本内容（移动端文本预览） */
export async function readText(agentId: number, path: string): Promise<{ok: boolean; content?: string; msg?: string}> {
    try {
        const res = await fetch(davUrl(path), {headers: davHeaders(agentId)});
        if (!res.ok) return {ok: false, msg: statusMessage(res.status)};
        return {ok: true, content: await res.text()};
    } catch (e: any) {
        return {ok: false, msg: e?.message || T("读取文件失败")};
    }
}

/** 下载为 Blob（Web 预览/下载） */
export async function fetchBlob(agentId: number, path: string): Promise<Blob | null> {
    try {
        const res = await fetch(davUrl(path), {headers: davHeaders(agentId)});
        if (!res.ok) return null;
        return await res.blob();
    } catch {
        return null;
    }
}

/**
 * 自包含下载地址：供 <Image>、<a download>、系统下载等无法携带 header 的场景使用。
 * manager 网关支持从查询参数读取 JWT 与 agentId。
 */
export function downloadUrl(agentId: number, path: string): string {
    const token = AuthStorage.getToken();
    const authPart = token ? `&access_token=${encodeURIComponent(token)}` : "";
    return `${davUrl(path)}?agentId=${agentId}${authPart}`;
}

/** Web 端上传：PUT 原始文件 */
export async function putFile(agentId: number, dirPath: string, file: any): Promise<WebdavResult> {
    try {
        const target = joinPath(dirPath, file.name);
        const res = await fetch(davUrl(target), {
            method: "PUT",
            headers: davHeaders(agentId),
            body: file,
        });
        if (res.ok) return {ok: true};
        return {ok: false, msg: statusMessage(res.status)};
    } catch (e: any) {
        return {ok: false, msg: e?.message || T("上传失败")};
    }
}

/** 移动端上传：以二进制方式 PUT 本地文件 */
export async function putLocalFile(agentId: number, dirPath: string, uri: string, name: string): Promise<WebdavResult> {
    try {
        const target = joinPath(dirPath, name);
        const res = await FS.uploadAsync(davUrl(target), uri, {
            httpMethod: "PUT",
            headers: davHeaders(agentId),
            uploadType: FS.FileSystemUploadType.BINARY_CONTENT,
        });
        if (res.status >= 200 && res.status < 300) return {ok: true};
        return {ok: false, msg: statusMessage(res.status)};
    } catch (e: any) {
        return {ok: false, msg: e?.message || T("上传失败")};
    }
}

export const WebdavClient = {
    listDir,
    makeDir,
    removeEntry,
    moveEntry,
    readText,
    fetchBlob,
    downloadUrl,
    putFile,
    putLocalFile,
    isWeb: Platform.OS === "web",
};
