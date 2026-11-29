import {Injectable, Logger} from "@nestjs/common";
import fs from "node:fs";
import path from "node:path";
import {IFileEntry, IFileListResult, IFileOperationResult} from "@rsm/shared-all";
import config from "../config/config.js";

/**
 * 文件管理服务。
 * 基于 config.yaml 中配置的 locations（别名 -> 物理路径）提供文件浏览与操作。
 * 所有操作严格限制在已挂载的 location 目录内，防止路径穿越。
 */
@Injectable()
export class FileService {
    private readonly logger = new Logger("FileService");

    /** 解析别名路径（如 /Pictures -> 实际物理路径 /home/user/Pictures） */
    private resolveRealPath(aliasPath: string): { alias: string; realPath: string } | null {
        // aliasPath 形如 "/Pictures/xxx" 或 "/Pictures"
        const normalized = ('/' + aliasPath).replace(/\/+/g, '/');
        for (const loc of config.app.locations) {
            const aliasPrefix = `/${loc.alias.trim()}`;
            if (normalized === aliasPrefix || normalized.startsWith(aliasPrefix + '/')) {
                const relative = normalized.slice(aliasPrefix.length).replace(/^\/+/, '');
                const realPath = path.join(loc.path, relative);
                return {alias: loc.alias, realPath};
            }
        }
        return null;
    }

    /** 校验解析后的真实路径是否仍落在 location 目录内（防穿越） */
    private isWithinLocation(realPath: string, loc: {path: string}): boolean {
        const resolved = path.resolve(realPath);
        const base = path.resolve(loc.path);
        return resolved === base || resolved.startsWith(base + path.sep);
    }

    /** 列出目录内容 */
    async listDirectory(aliasPath: string): Promise<IFileListResult> {
        // 根路径：返回所有挂载点
        const normalized = aliasPath === '/' || aliasPath === '' || !aliasPath;
        if (normalized) {
            const entries: IFileEntry[] = config.app.locations.map(loc => ({
                name: loc.alias,
                path: `/${loc.alias}`,
                isDirectory: true,
                size: 0,
                modified: Date.now(),
            }));
            return {path: '/', parent: null, entries};
        }

        const resolved = this.resolveRealPath(aliasPath);
        if (!resolved) {
            throw new Error(`path not mounted: ${aliasPath}`);
        }
        const loc = config.app.locations.find(l => l.alias === resolved.alias)!;
        if (!this.isWithinLocation(resolved.realPath, loc)) {
            throw new Error('path traversal denied');
        }

        const stat = await fs.promises.stat(resolved.realPath);
        if (!stat.isDirectory()) {
            throw new Error('not a directory');
        }

        const names = await fs.promises.readdir(resolved.realPath);
        const entries: IFileEntry[] = [];
        for (const name of names) {
            const full = path.join(resolved.realPath, name);
            try {
                const st = await fs.promises.stat(full);
                const aliasFull = '/' + loc.alias + '/' + path.relative(loc.path, full).replace(/\\/g, '/');
                entries.push({
                    name,
                    path: aliasFull,
                    isDirectory: st.isDirectory(),
                    size: st.size,
                    modified: st.mtimeMs,
                });
            } catch (e) {
                // 跳过无法读取的条目
            }
        }
        entries.sort((a, b) => {
            if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
            return a.name.localeCompare(b.name);
        });

        // 计算当前目录的别名路径（不带尾部斜杠）
        const currentAlias = '/' + loc.alias + '/' + path.relative(loc.path, resolved.realPath).replace(/\\/g, '/');
        const relToLoc = path.relative(loc.path, resolved.realPath);
        const parentAlias = relToLoc === ''
            ? '/'
            : ('/' + loc.alias + '/' + path.relative(loc.path, path.dirname(resolved.realPath)).replace(/\\/g, '/'));

        return {
            path: currentAlias.replace(/\/+$/, '') || `/${loc.alias}`,
            parent: parentAlias === `/${loc.alias}` && relToLoc !== '' ? `/${loc.alias}` : (relToLoc === '' ? '/' : parentAlias),
            entries,
        };
    }

    /** 读取文件内容（文本） */
    async readFile(aliasPath: string): Promise<{content: string; isBinary: boolean}> {
        const resolved = this.resolveRealPath(aliasPath);
        if (!resolved) throw new Error('path not mounted');
        const loc = config.app.locations.find(l => l.alias === resolved.alias)!;
        if (!this.isWithinLocation(resolved.realPath, loc)) throw new Error('path traversal denied');

        const stat = await fs.promises.stat(resolved.realPath);
        if (stat.isDirectory()) throw new Error('is a directory');

        // 仅对文本文件返回内容，二进制返回标记
        const buf = await fs.promises.readFile(resolved.realPath);
        const isBinary = this.isBinaryBuffer(buf);
        return {
            content: isBinary ? '' : buf.toString('utf8'),
            isBinary,
        };
    }

    private isBinaryBuffer(buf: Buffer): boolean {
        const sample = buf.subarray(0, 8000);
        for (let i = 0; i < sample.length; i++) {
            if (sample[i] === 0) return true;
        }
        return false;
    }

    /** 文件操作：delete / move / copy / mkdir */
    async operate(op: 'delete' | 'move' | 'copy' | 'mkdir', source: string, target?: string): Promise<IFileOperationResult> {
        const srcResolved = this.resolveRealPath(source);
        if (!srcResolved) throw new Error(`source path not mounted: ${source}`);
        const srcLoc = config.app.locations.find(l => l.alias === srcResolved.alias)!;
        if (!this.isWithinLocation(srcResolved.realPath, srcLoc)) throw new Error('path traversal denied');

        try {
            switch (op) {
                case 'delete': {
                    const st = await fs.promises.stat(srcResolved.realPath);
                    if (st.isDirectory()) {
                        await fs.promises.rm(srcResolved.realPath, {recursive: true});
                    } else {
                        await fs.promises.unlink(srcResolved.realPath);
                    }
                    return {success: true, message: 'deleted'};
                }
                case 'mkdir': {
                    await fs.promises.mkdir(srcResolved.realPath, {recursive: true});
                    return {success: true, message: 'created'};
                }
                case 'move':
                case 'copy': {
                    if (!target) throw new Error('target path required');
                    const dstResolved = this.resolveRealPath(target);
                    if (!dstResolved) throw new Error(`target path not mounted: ${target}`);
                    const dstLoc = config.app.locations.find(l => l.alias === dstResolved.alias)!;
                    if (!this.isWithinLocation(dstResolved.realPath, dstLoc)) throw new Error('path traversal denied');
                    if (op === 'move') {
                        await fs.promises.rename(srcResolved.realPath, dstResolved.realPath);
                    } else {
                        await this.copyRecursive(srcResolved.realPath, dstResolved.realPath);
                    }
                    return {success: true, message: op === 'move' ? 'moved' : 'copied'};
                }
                default:
                    throw new Error(`unsupported op: ${op}`);
            }
        } catch (e: any) {
            this.logger.warn(`file op failed: ${e?.message}`);
            return {success: false, message: e?.message || 'operation failed'};
        }
    }

    private async copyRecursive(src: string, dst: string): Promise<void> {
        const st = await fs.promises.stat(src);
        if (st.isDirectory()) {
            await fs.promises.mkdir(dst, {recursive: true});
            const names = await fs.promises.readdir(src);
            for (const name of names) {
                await this.copyRecursive(path.join(src, name), path.join(dst, name));
            }
        } else {
            await fs.promises.copyFile(src, dst);
        }
    }

    /** 获取文件用于下载（返回物理路径） */
    async getFilePathForDownload(aliasPath: string): Promise<{realPath: string; name: string}> {
        const resolved = this.resolveRealPath(aliasPath);
        if (!resolved) throw new Error('path not mounted');
        const loc = config.app.locations.find(l => l.alias === resolved.alias)!;
        if (!this.isWithinLocation(resolved.realPath, loc)) throw new Error('path traversal denied');
        const stat = await fs.promises.stat(resolved.realPath);
        if (stat.isDirectory()) throw new Error('is a directory');
        return {realPath: resolved.realPath, name: path.basename(resolved.realPath)};
    }

    /** 上传文件的落盘路径（限定在 location 内） */
    async getUploadTarget(aliasPath: string, fileName: string): Promise<string> {
        const resolved = this.resolveRealPath(aliasPath);
        if (!resolved) throw new Error('path not mounted');
        const loc = config.app.locations.find(l => l.alias === resolved.alias)!;
        const target = path.join(resolved.realPath, fileName);
        if (!this.isWithinLocation(target, loc)) throw new Error('path traversal denied');
        return target;
    }
}
