/**
 * SEA 运行时前置代码（以 esbuild 的 --banner 注入到 bundle 最顶部执行）
 *
 * 为什么需要：
 *  - SEA 的虚拟文件系统无法 dlopen 原生模块 .node；
 *  - better-sqlite3 的 lib/binding.js 用 __dirname 定位 prebuilds/*.node，
 *    bundle 后 __dirname 指向虚拟路径，必然失败；
 *  - TypeORM 通过 PlatformTools.load('better-sqlite3') 动态 require，无法被静态打包。
 *
 * 做法：
 *  把内嵌在 SEA assets 里的 better-sqlite3 包（lib + 目标平台 .node）释放到临时目录，
 *  再把模块解析请求 'better-sqlite3' 指向释放出来的 lib/index.js。
 *  这样 TypeORM 的 require 走完全正常的 Node 加载流程。
 *
 * 注意：本文件是「原样插入」的 banner，必须是自包含 IIFE，不能用 ESM 语法。
 */
(function () {
    var Module, path, fs, os, sea;
    try {
        Module = require('node:module');
        path = require('node:path');
        fs = require('node:fs');
        os = require('node:os');
    } catch (e) {
        return;
    }
    try {
        sea = require('node:sea');
    } catch (e) {
        return; // 非 SEA 环境（普通 node 运行），什么都不用做
    }
    if (!sea || typeof sea.isSea !== 'function' || !sea.isSea()) return;

    var ASSET_PREFIX = 'bs/';
    var cacheRoot = path.join(os.tmpdir(), 'rsm-sea-native');
    var pkgDir = path.join(cacheRoot, 'better-sqlite3');
    var entry = path.join(pkgDir, 'lib', 'index.js');

    try {
        if (!fs.existsSync(entry)) {
            var keys = sea.getAssetKeys();
            for (var i = 0; i < keys.length; i++) {
                var key = keys[i];
                if (key.indexOf(ASSET_PREFIX) !== 0) continue;
                var rel = key.slice(ASSET_PREFIX.length);
                var dest = path.join(pkgDir, rel);
                fs.mkdirSync(path.dirname(dest), {recursive: true});
                // 先写临时文件再改名，避免并发启动读到半截文件
                var tmp = dest + '.' + process.pid + '.tmp';
                fs.writeFileSync(tmp, Buffer.from(sea.getAsset(key)));
                fs.renameSync(tmp, dest);
            }
        }
    } catch (e) {
        console.warn('[sea] 释放原生模块失败:', e && e.message);
    }

    // SEA 环境下 require() 只允许内置模块（普通模块名会直接抛 "No such built-in module"），
    // 因此必须用 createRequire 从真实文件路径加载，再 patch Module.prototype.require 拦截。
    var betterSqlite3 = null;
    try {
        var createRequire = Module.createRequire;
        var localRequire = createRequire(entry);
        betterSqlite3 = localRequire(entry);
    } catch (e) {
        console.warn('[sea] 加载 better-sqlite3 失败:', e && e.message);
    }

    if (betterSqlite3) {
        // SEA 的 require 只允许内置模块，且 require 在模块创建时已绑定函数引用，
        // patch Module.prototype.require / Module._load 都无法可靠拦截 TypeORM 的调用。
        // 因此改用「显式注入」：把驱动挂到 globalThis，由 OrmModule 读取并作为
        // TypeOrmModule.forRoot({ driver }) 传入 —— 这是 TypeORM 支持的扩展点。
        try {
            globalThis.__RSM_SQLITE_DRIVER__ = betterSqlite3;
            if (process.env.RSM_SEA_DEBUG) {
                console.log('[sea] better-sqlite3 已注入 globalThis.__RSM_SQLITE_DRIVER__');
            }
        } catch (e) {
            console.warn('[sea] 驱动注入失败:', e && e.message);
        }
    }
})();
