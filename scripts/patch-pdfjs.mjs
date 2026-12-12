#!/usr/bin/env node
/**
 * 修补 pdfjs 的 fake-worker 动态 import，使 Metro 能完成 production 打包。
 *
 * 背景：
 *   @file-viewer/renderer-pdf 内置的 pdfjs 在 `_setupFakeWorkerGlobal` 里写了
 *   `await import(this.workerSrc)` —— 参数是变量，Metro 静态分析无法处理，打包直接失败：
 *     SyntaxError: Invalid call at line 29: import(this.workerSrc)
 *
 * 处理：
 *   改成 `new Function(...)` 运行时构造 import。Metro 不会静态分析函数体内容，
 *   而运行时行为等价（fake worker 分支仍能正常工作）。
 *
 * 说明：
 *   正常预览走的是 asset options 里配置的真 worker（public/file-viewer/*），
 *   不会进入 fake worker 分支，因此该改动对功能无影响。
 *
 * 幂等：重复执行不会重复替换。
 */
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const NEEDLE = 'const worker=await import(this.workerSrc);';
const REPLACEMENT = 'const worker=await (new Function("u","return import(u)"))(this.workerSrc);';

/** 递归查找所有 pdfjs 的 pdf.mjs（进入 node_modules，因为 pnpm 的包就在其中） */
function findPdfjsFiles(dir, found = [], depth = 0) {
    if (depth > 8) return found;
    let entries;
    try {
        entries = fs.readdirSync(dir, {withFileTypes: true});
    } catch {
        return found;
    }
    for (const e of entries) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) {
            if (e.name === '.git') continue;
            findPdfjsFiles(p, found, depth + 1);
        } else if (e.name === 'pdf.mjs') {
            found.push(p);
        }
    }
    return found;
}

/** 只扫描 pnpm 里 renderer-pdf 相关目录，避免遍历整个 .pnpm */
function findPdfjsDirs(pnpmDir) {
    const dirs = [];
    let entries;
    try {
        entries = fs.readdirSync(pnpmDir, {withFileTypes: true});
    } catch {
        return dirs;
    }
    for (const e of entries) {
        if (!e.isDirectory()) continue;
        if (!e.name.startsWith('@file-viewer+renderer-pdf@')) continue;
        dirs.push(path.join(pnpmDir, e.name));
    }
    return dirs;
}

function main() {
    const pnpmDir = path.join(ROOT, 'node_modules/.pnpm');
    if (!fs.existsSync(pnpmDir)) {
        console.log('[patch-pdfjs] 未找到 node_modules/.pnpm，跳过（请先安装依赖）');
        return;
    }

    const files = [];
    for (const dir of findPdfjsDirs(pnpmDir)) {
        findPdfjsFiles(dir, files);
    }

    if (files.length === 0) {
        console.log('[patch-pdfjs] 未找到 pdf.mjs，跳过（可能尚未安装依赖）');
        return;
    }

    let patched = 0;
    let skipped = 0;
    for (const file of files) {
        let content;
        try {
            content = fs.readFileSync(file, 'utf8');
        } catch {
            continue;
        }
        if (content.includes(REPLACEMENT)) {
            skipped++;
            continue;
        }
        if (!content.includes(NEEDLE)) {
            skipped++;
            continue;
        }
        fs.writeFileSync(file, content.split(NEEDLE).join(REPLACEMENT), 'utf8');
        patched++;
        console.log(`[patch-pdfjs] 已修补: ${path.relative(ROOT, file)}`);
    }

    console.log(`[patch-pdfjs] 完成：修补 ${patched} 个，跳过 ${skipped} 个`);
}

main();
