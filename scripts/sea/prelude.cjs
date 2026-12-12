/**
 * SEA 运行时前置处理（必须在应用代码之前执行）
 *
 * 解决两个问题：
 * 1. 原生模块 .node 无法从 SEA 的虚拟文件系统 dlopen → 从内嵌 assets 释放到临时目录，
 *    再通过 patch Module._resolveFilename 把 *.node 请求指向该文件。
 * 2. TypeORM 通过 PlatformTools.load('better-sqlite3') 动态 require，esbuild 无法静态打包
 *    → 这里显式 require 一次（会被 bundle 进产物），再 patch Module.prototype.require 拦截。
 */
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const Module = require('node:module');

let nativeBindingPath = null;

function isSea() {
    try {
        const sea = require('node:sea');
        return typeof sea.isSea === 'function' ? sea.isSea() : false;
    } catch {
        return false;
    }
}

if (isSea()) {
    const sea = require('node:sea');
    // 释放 .node 到临时目录（按 平台-架构 命名，避免多版本互相覆盖）
    const dir = path.join(os.tmpdir(), 'rsm-native');
    fs.mkdirSync(dir, {recursive: true});
    const target = path.join(dir, `better_sqlite3-${process.platform}-${process.arch}.node`);
    if (!fs.existsSync(target)) {
        const asset = sea.getAsset('better_sqlite3.node');
        // 先写临时文件再改名，避免并发启动时读到写了一半的文件
        const tmp = `${target}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, Buffer.from(asset));
        fs.renameSync(tmp, target);
    }
    nativeBindingPath = target;
}

// 1) 拦截 .node 请求 → 指向释放出来的真实文件
if (nativeBindingPath) {
    const origResolve = Module._resolveFilename;
    Module._resolveFilename = function (request, ...rest) {
        if (typeof request === 'string' && request.endsWith('.node')) {
            return nativeBindingPath;
        }
        return origResolve.call(this, request, ...rest);
    };
}

// 2) 显式加载 better-sqlite3（让 esbuild 把它打包进来），并拦截动态 require。
//    拦截点用 Module._load —— 它是 require() 的核心实现，TypeORM 的
//    PlatformTools.load('better-sqlite3') 与 esbuild 包装后的 __require 最终都会走到这里；
//    只 patch Module.prototype.require 会漏掉 esbuild 的包装层。
let betterSqlite3 = null;
try {
    betterSqlite3 = require('better-sqlite3');
} catch (e) {
    // 打包阶段可能因环境差异失败；运行时若真的用到会由 TypeORM 报出更明确的错误
    console.warn('[sea-prelude] better-sqlite3 预加载失败:', e && e.message);
}

if (betterSqlite3) {
    const origLoad = Module._load;
    Module._load = function (request, parent, isMain) {
        if (request === 'better-sqlite3') return betterSqlite3;
        return origLoad.apply(this, arguments);
    };
}
