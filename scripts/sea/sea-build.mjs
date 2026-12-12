/**
 * SEA（Node.js Single Executable Applications）打包工具集
 *
 * 流程：esbuild bundle → 生成 SEA blob（内嵌 better-sqlite3 的 lib + 单平台 .node）
 *      → postject 注入到目标平台的 node 二进制
 */
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';

/** 目标平台定义：产物后缀 / Node 发行包标识 / 原生模块文件名 */
export const PLATFORMS = [
    {name: 'win-x64', nodeDist: 'win-x64', nodeInner: 'node.exe', ext: '.exe', addon: 'win32-x64.node'},
    {name: 'linux-amd64', nodeDist: 'linux-x64', nodeInner: 'bin/node', ext: '', addon: 'linux-x64.node'},
    {name: 'linux-arm64', nodeDist: 'linux-arm64', nodeInner: 'bin/node', ext: '', addon: 'linux-arm64.node'},
];

const NODE_VERSION = process.versions.node;

/**
 * 用 esbuild 把应用 bundle 成单个 CJS 文件
 * banner 提供 SEA 运行时前置逻辑（释放原生模块 + 注入驱动）
 */
export async function bundleApp({entry, outfile, bannerPath}) {
    const banner = fs.readFileSync(bannerPath, 'utf8');
    await esbuild.build({
        entryPoints: [entry],
        bundle: true,
        platform: 'node',
        format: 'cjs',
        target: 'node22',
        outfile,
        external: [
            'better-sqlite3',
            '*.node',
            '@nestjs/websockets',
            '@nestjs/microservices',
            '@nestjs/platform-socket.io',
            '@nestjs/platform-ws',
        ],
        banner: {
            js: `${banner}\nvar __metaUrl = require('url').pathToFileURL(__filename).href;`,
        },
        define: {'import.meta.url': '__metaUrl'},
        logLevel: 'error',
        minify: false,
        sourcemap: false,
    });
}

/**
 * 收集 better-sqlite3 需要随二进制分发的文件：lib/*.js + 单平台 .node
 * assets key 统一加 "bs/" 前缀，banner 按此前缀释放
 */
export function collectBetterSqlite3Assets(pkgDir, addonFile, prefix = 'bs/') {
    const assets = {};
    const walk = (dir, rel) => {
        for (const e of fs.readdirSync(dir, {withFileTypes: true})) {
            const p = path.join(dir, e.name);
            const r = rel ? `${rel}/${e.name}` : e.name;
            if (e.isDirectory()) walk(p, r);
            else assets[`${prefix}${r}`] = p;
        }
    };
    // rel 初值必须是 'lib'，否则释放后文件会平铺到包根目录
    walk(path.join(pkgDir, 'lib'), 'lib');
    assets[`${prefix}prebuilds/${addonFile}`] = path.join(pkgDir, 'prebuilds', addonFile);
    return assets;
}

/** 生成 SEA blob */
export function makeBlob({bundlePath, blobPath, assets, workDir}) {
    const cfgPath = path.join(workDir, 'sea-config.json');
    fs.writeFileSync(cfgPath, JSON.stringify({
        main: bundlePath,
        output: blobPath,
        disableExperimentalSEAWarning: true,
        assets,
    }, null, 2));
    execFileSync(process.execPath, ['--experimental-sea-config', cfgPath], {stdio: 'pipe'});
}

/**
 * 取目标平台的 node 二进制（带本地缓存，避免重复下载 ~54MB）
 * Windows 用官方 node.exe；Linux 用官方 tar.gz 里的 bin/node
 */
export async function fetchNodeBinary({platform, cacheDir, log}) {
    const cached = path.join(cacheDir, `node-${NODE_VERSION}-${platform.name}${platform.ext}`);
    if (fs.existsSync(cached)) {
        return cached;
    }
    fs.mkdirSync(cacheDir, {recursive: true});

    const base = `https://nodejs.org/dist/v${NODE_VERSION}`;
    if (platform.nodeDist === 'win-x64') {
        const url = `${base}/win-x64/node.exe`;
        log(`  下载 Node 二进制 ${platform.nodeDist} ...`);
        await download(url, cached);
        return cached;
    }

    // Linux: 下载 tar.gz 并取出 bin/node
    const tarName = `node-v${NODE_VERSION}-${platform.nodeDist}.tar.gz`;
    const tarPath = path.join(cacheDir, tarName);
    const url = `${base}/${tarName}`;
    log(`  下载 Node 二进制 ${platform.nodeDist}（约 54MB）...`);
    await download(url, tarPath);

    const inner = `node-v${NODE_VERSION}-${platform.nodeDist}/${platform.nodeInner}`;
    // 必须用相对路径 + cwd：Windows 的 bsdtar 会把 "D:\..." 里的盘符当成远程主机
    execFileSync('tar', ['-xzf', tarName, inner], {cwd: cacheDir, stdio: 'pipe'});
    const extracted = path.join(cacheDir, inner);
    fs.copyFileSync(extracted, cached);
    // 清理解压出来的目录，只留二进制
    fs.rmSync(path.join(cacheDir, `node-v${NODE_VERSION}-${platform.nodeDist}`), {recursive: true, force: true});
    fs.unlinkSync(tarPath);
    return cached;
}

/** 简易下载（跟随重定向） */
async function download(url, dest) {
    const res = await fetch(url, {redirect: 'follow'});
    if (!res.ok) throw new Error(`下载失败 ${res.status}: ${url}`);
    const buf = Buffer.from(await res.arrayBuffer());
    fs.writeFileSync(dest, buf);
}

/** Node SEA 的固定 fuse 标识（官方常量，不能改） */
const SEA_FUSE = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';

/**
 * 注入 blob 到 node 二进制，产出最终可执行文件
 */
export function inject({nodeBin, outFile, blobPath, postjectBin}) {
    fs.copyFileSync(nodeBin, outFile);
    execFileSync(process.execPath, [
        postjectBin,
        outFile,
        'NODE_SEA_BLOB',
        blobPath,
        '--sentinel-fuse',
        SEA_FUSE,
    ], {stdio: 'pipe'});
    if (process.platform !== 'win32') {
        fs.chmodSync(outFile, 0o755);
    }
}

/**
 * 一次性构建多平台二进制，直接输出到 outputDir
 * @returns {Promise<{platform: string, file: string, size: number}[]>}
 */
export async function buildBinaries({appName, entry, bannerPath, betterSqlite3Dir, workDir, outputDir, cacheDir, postjectBin, log}) {
    fs.mkdirSync(workDir, {recursive: true});
    fs.mkdirSync(outputDir, {recursive: true});
    const bundlePath = path.join(workDir, 'bundle.cjs');

    log(`  打包 JS bundle（esbuild）...`);
    await bundleApp({entry, outfile: bundlePath, bannerPath});
    const bundleMb = (fs.statSync(bundlePath).size / 1024 / 1024).toFixed(1);
    log(`  bundle 完成：${bundleMb} MB`);

    const results = [];
    for (const p of PLATFORMS) {
        log(`  构建 ${p.name} ...`);
        const assets = collectBetterSqlite3Assets(betterSqlite3Dir, p.addon);
        const blobPath = path.join(workDir, `blob-${p.name}.bin`);
        makeBlob({bundlePath, blobPath, assets, workDir});

        const nodeBin = await fetchNodeBinary({platform: p, cacheDir, log});
        // 直接输出到目标目录，避免二次复制时被清理逻辑误删
        const outFile = path.join(outputDir, `${appName}-${p.name}${p.ext}`);
        inject({nodeBin, outFile, blobPath, postjectBin});

        const size = fs.statSync(outFile).size;
        results.push({platform: p.name, file: outFile, size});
        log(`    ${appName}-${p.name}${p.ext}  ${(size / 1024 / 1024).toFixed(1)} MB`);

        fs.rmSync(blobPath, {force: true});
    }

    // 清理 workDir 的中间文件（bundle / sea-config），二进制已在 outputDir
    for (const f of fs.readdirSync(workDir)) {
        const p = path.join(workDir, f);
        if (fs.statSync(p).isDirectory()) continue;
        fs.rmSync(p, {force: true});
    }
    return results;
}
