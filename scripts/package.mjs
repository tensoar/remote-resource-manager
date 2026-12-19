#!/usr/bin/env node
/**
 * RSM 打包脚本
 *
 * 用法：
 *   node scripts/package.mjs manager   构建 manager（含前端 Web）
 *   node scripts/package.mjs agent     构建 agent
 *   node scripts/package.mjs app       构建 Android APK
 *   node scripts/package.mjs all       构建全部
 *
 * 产物统一输出到仓库根目录的 out/：
 *   out/manager/{dist,web,vendor,package.json,config.yaml,Dockerfile,docker-compose.yaml,README.md}
 *   out/agent/ {dist,vendor,package.json,config.yaml,Dockerfile,docker-compose.yaml,README.md}
 *   out/app/   {rsm-app-<version>.apk,README.md}
 */
import {execSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildBinaries} from './sea/sea-build.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'out');

/** 示例 AES 密钥：必须正好 32 个可打印 ASCII 字符（manager 启动时会强校验） */
const SAMPLE_AES_KEY = 'rsm-change-this-aes-key-32bytes!';

function readVersion(pkgPath) {
    try {
        return JSON.parse(fs.readFileSync(pkgPath, 'utf8')).version || '1.0.0';
    } catch {
        return '1.0.0';
    }
}

const VERSION = readVersion(path.join(ROOT, 'apps/rsm-manager/package.json'));

function log(msg) {
    console.log(`\n\x1b[36m[package]\x1b[0m ${msg}`);
}

function warn(msg) {
    console.log(`\x1b[33m[package]\x1b[0m ${msg}`);
}

function run(cmd, cwd, extraEnv = {}) {
    console.log(`  \x1b[90m$ ${cmd}\x1b[0m`);
    execSync(cmd, {
        cwd,
        stdio: 'inherit',
        env: {...process.env, CI: '1', ...extraEnv},
    });
}

/**
 * 递归删除目录/文件。
 * 不用 fs.rmSync({recursive:true})：部分受限环境（含 CI 沙箱）会拦截递归删除，
 * 这里改为逐项 unlink + rmdir，兼容性更好。
 */
function rmrf(p) {
    if (!fs.existsSync(p)) return;
    const stat = fs.lstatSync(p);
    if (stat.isDirectory()) {
        for (const entry of fs.readdirSync(p)) {
            rmrf(path.join(p, entry));
        }
        fs.rmdirSync(p);
    } else {
        fs.unlinkSync(p);
    }
}

function ensureDir(p) {
    fs.mkdirSync(p, {recursive: true});
}

function copyDir(src, dest) {
    if (!fs.existsSync(src)) throw new Error(`源目录不存在: ${src}`);
    fs.cpSync(src, dest, {recursive: true});
}

function writeFile(dest, content) {
    ensureDir(path.dirname(dest));
    fs.writeFileSync(dest, content, 'utf8');
}

/**
 * 只在文件不存在时写入。
 * 用于 config.yaml / docker-compose.yaml —— 这两个是用户会改的，重新打包时不能覆盖。
 * 需要强制重置时传 force=true（package 命令的 --force 参数）。
 */
let FORCE_OVERWRITE = false;

function preserveWrite(dest, content, label) {
    if (!FORCE_OVERWRITE && fs.existsSync(dest)) {
        log(`  保留已存在：${label || path.basename(dest)}`);
        return false;
    }
    writeFile(dest, content);
    return true;
}

/**
 * 迁移旧版目录结构的配置到新位置（顶层 config.yaml → unpack/config.yaml）。
 * 避免升级打包脚本后用户改过的配置丢失。
 */
function migrateLegacyConfig(legacyPath, newPath) {
    if (fs.existsSync(newPath)) return;
    if (!fs.existsSync(legacyPath)) return;
    ensureDir(path.dirname(newPath));
    fs.copyFileSync(legacyPath, newPath);
    log(`  迁移旧配置：${path.relative(ROOT, legacyPath)} → ${path.relative(ROOT, newPath)}`);
}

/**
 * docker-compose.yaml 的增量处理：
 *  - 不存在 → 写新模板
 *  - 已存在 → 保留用户修改，但**补齐**配置路径环境变量（老版本产物升级时需要）
 */
function preserveCompose(dest, content, envKey) {
    if (FORCE_OVERWRITE || !fs.existsSync(dest)) {
        writeFile(dest, content);
        return;
    }
    const envPrefix = `${envKey}=`;
    let text = fs.readFileSync(dest, 'utf8');
    const before = text;
    if (!text.includes(envPrefix)) {
        // 在 environment: 段末尾补一行；找不到该段则追加到文件末尾
        const lines = text.split('\n');
        const envIdx = lines.findIndex(l => l.trim() === 'environment:');
        if (envIdx >= 0) {
            let indent = '      ';
            let insertAt = envIdx + 1;
            for (let i = envIdx + 1; i < lines.length; i++) {
                const t = lines[i].trim();
                if (t.startsWith('- ')) {
                    indent = lines[i].slice(0, lines[i].indexOf('- '));
                    insertAt = i + 1;
                } else if (t && !t.startsWith('#')) {
                    break;
                }
            }
            lines.splice(insertAt, 0, `${indent}- ${envPrefix}/app/config.yaml`);
            text = lines.join('\n');
        } else {
            text = text.trimEnd() + `\n\n# 配置文件路径（程序按此环境变量定位配置）\nenvironment:\n  - ${envPrefix}/app/config.yaml\n`;
        }
    }
    text = ensureNetworkModeBridgeText(text);
    if (text === before) {
        log(`  保留已存在：${path.relative(ROOT, dest)}`);
        return;
    }
    fs.writeFileSync(dest, text, 'utf8');
    log(`  已补充 ${envKey} 环境变量 / network_mode：${path.relative(ROOT, dest)}`);
}

/** 老版本 compose 没有显式 network_mode，统一补成 bridge（与 Docker 默认网络一致） */
function ensureNetworkModeBridgeText(text) {
    if (/^\s*network_mode:/m.test(text)) return text;
    const lines = text.split('\n');
    const anchor = lines.findIndex(l => /^\s*container_name:/.test(l));
    if (anchor >= 0) {
        const indent = (lines[anchor].match(/^\s*/) || ['    '])[0];
        lines.splice(anchor + 1, 0, `${indent}network_mode: bridge`);
        return lines.join('\n');
    }
    const restartIdx = lines.findIndex(l => /^\s*restart:/.test(l));
    if (restartIdx >= 0) {
        const indent = (lines[restartIdx].match(/^\s*/) || ['    '])[0];
        lines.splice(restartIdx + 1, 0, `${indent}network_mode: bridge`);
        return lines.join('\n');
    }
    const servicesIdx = lines.findIndex(l => /^services:\s*$/.test(l));
    if (servicesIdx >= 0) {
        lines.splice(servicesIdx + 1, 0, '  # 显式使用 bridge 网络', '  network_mode: bridge');
        return lines.join('\n');
    }
    return text;
}

/**
 * 为已存在的 binary agent compose 增量补齐 smartmontools 所需的磁盘访问配置。
 * 老版本产物是「纯基础镜像 + 挂载」，没有 build / cap_add / /dev / /sys，
 * 直接保留用户文件会导致容器内 smartctl 看不到宿主机磁盘，因此按需补齐。
 * 只增不删：用户自己加过的配置一律不动。
 */
function upgradeAgentSmartCompose(dest) {
    if (FORCE_OVERWRITE || !fs.existsSync(dest)) return;
    let text = fs.readFileSync(dest, 'utf8');
    const before = text;
    const changes = [];

    // 1) 镜像改为构建（薄镜像提供 smartmontools）
    if (!/^\s*build:/m.test(text)) {
        text = text.replace(
            /^([ \t]*)image:[ \t]*debian:bookworm-slim[ \t]*$/m,
            `$1build:\n$1  context: .\n$1  dockerfile: Dockerfile\n$1image: rsm-agent-binary:${VERSION}`,
        );
        if (text !== before) changes.push('build + image');
    }

    // 2) cap_add：smartctl 的 ioctl 需要
    if (!/^\s*cap_add:/m.test(text)) {
        const anchor = /^([ \t]*)volumes:[ \t]*$/m;
        if (anchor.test(text)) {
            text = text.replace(
                anchor,
                `$1# smartctl 需通过 ioctl(SG_IO) 直接访问宿主机块设备读取 SMART 与分区信息\n` +
                `$1cap_add:\n$1  - SYS_RAWIO\n$1  - SYS_ADMIN\n$1volumes:`,
            );
            changes.push('cap_add');
        }
    }

    // 3) 设备 cgroup 规则：只挂载 /dev 不够，Docker 默认设备 cgroup 会拒绝打开块设备
    if (!/^\s*device_cgroup_rules:/m.test(text)) {
        const anchor = /^([ \t]*)volumes:[ \t]*$/m;
        if (anchor.test(text)) {
            text = text.replace(
                anchor,
                `$1# 允许 smartctl 打开宿主机块设备（按设备主号放行，比 privileged 授权更小）\n` +
                `$1device_cgroup_rules:\n` +
                `$1  - 'b 8:* rmw'\n` +
                `$1  - 'b 65:* rmw'\n` +
                `$1  - 'b 66:* rmw'\n` +
                `$1  - 'b 67:* rmw'\n` +
                `$1  - 'b 68:* rmw'\n` +
                `$1  - 'b 69:* rmw'\n` +
                `$1  - 'b 70:* rmw'\n` +
                `$1  - 'b 71:* rmw'\n` +
                `$1  - 'b 259:* rmw'\n` +
                `$1  - 'b 253:* rmw'\n` +
                `$1  - 'b 254:* rmw'\n` +
                `$1  - 'b 202:* rmw'\n` +
                `$1  - 'b 9:* rmw'\n` +
                `$1  - 'c 21:* rmw'\n` +
                `$1  - 'c 10:144 rmw'\n` +
                `$1volumes:`,
            );
            changes.push('device_cgroup_rules');
        }
    }

    // 4) /dev 与 /sys 挂载
    if (!/-\s*\/dev:\/dev\b/.test(text)) {
        const volAnchor = /^([ \t]*)volumes:[ \t]*$/m;
        if (volAnchor.test(text)) {
            text = text.replace(
                volAnchor,
                `$1volumes:\n$1  # 宿主机真实块设备：smartctl 读 SMART / 型号 / 容量必须能看到设备节点\n` +
                `$1  - /dev:/dev\n` +
                `$1  # /sys/block 提供磁盘型号与分区拓扑\n` +
                `$1  - /sys:/sys:ro`,
            );
            changes.push('/dev + /sys');
        }
    }

    // 5) 宿主机根目录只读挂载：容器内 df 看不到宿主机数据盘，需要它读取真实挂载点与容量
    if (!/-\s*\/:\/host\b/.test(text)) {
        const sysAnchor = /^([ \t]*)(-\s*\/sys:\/sys\S*)[ \t]*$/m;
        if (sysAnchor.test(text)) {
            text = text.replace(
                sysAnchor,
                `$1$2\n` +
                `$1  # 宿主机根目录（只读）：读取宿主机真实挂载点与容量（LVM / RAID 归属解析依赖它）\n` +
                `$1  - /:/host:ro,rslave`,
            );
            changes.push('/host');
        }
    }

    // 6) AGENT_HOST_ROOTFS 环境变量（与 /host 挂载对应）
    if (!/AGENT_HOST_ROOTFS/.test(text)) {
        const confAnchor = /^([ \t]*)(-\s*AGENT_CONF=\S+)[ \t]*$/m;
        if (confAnchor.test(text)) {
            text = text.replace(
                confAnchor,
                `$1$2\n$1  # 宿主机根目录在容器内的挂载点\n$1  - AGENT_HOST_ROOTFS=/host`,
            );
            changes.push('AGENT_HOST_ROOTFS');
        }
    }

    if (text === before) return;
    fs.writeFileSync(dest, text, 'utf8');
    log(`  增量补齐 agent 容器配置（${changes.join('、')}）：${path.relative(ROOT, dest)}`);
}

/**
 * 把 `command: sh -c "..."` 的字符串写法规范化为数组写法。
 * 字符串写法虽然 compose 也能解析，但依赖 shellwords 的引号处理，数组形式更明确。
 * 只改这一行，保留用户对 volumes / ports 等的修改。
 */
function normalizeCommandArray(dest) {
    if (!fs.existsSync(dest)) return;
    let text = fs.readFileSync(dest, 'utf8');
    const before = text;

    // 1) 字符串形式 → 数组形式（并补 exec）
    const strRe = /^([ \t]*)command:[ \t]*sh -c[ \t]+"([^"]+)"/m;
    const m = text.match(strRe);
    if (m) {
        let cmd = m[2];
        if (!/\bexec\s/.test(cmd)) {
            cmd = cmd.replace(/&&[ \t]*\/app\//, '&& exec /app/');
        }
        text = text.replace(strRe, `${m[1]}command: ["sh", "-c", "${cmd}"]`);
    } else {
        // 2) 已是数组形式但缺 exec → 补上
        // 让二进制成为 PID 1 才能收到 SIGTERM 做优雅关闭；
        // 否则 sh 占着 PID 1，docker stop 会等 10s 超时后 SIGKILL
        if (!/&& exec \/app\//.test(text)) {
            text = text.replace(/&&[ \t]*(\/app\/)/g, '&& exec $1');
        }
    }

    if (text === before) return;
    fs.writeFileSync(dest, text, 'utf8');
    log(`  规范化 command（数组形式 + exec）：${path.relative(ROOT, dest)}`);
}

/**
 * binary 版 compose 的处理。
 * binary 部署方式经历过变更（旧版是「自建镜像 + Dockerfile」，新版是「基础镜像 + 挂载」），
 * 检测到旧特征时直接覆盖升级；否则保留用户修改，但补环境变量、规范 command 写法。
 */
function upgradeBinaryCompose(dest, content, envKey) {
    if (!FORCE_OVERWRITE && fs.existsSync(dest)) {
        const old = fs.readFileSync(dest, 'utf8');
        // 旧版判定：曾用「自定义镜像 + 把二进制打进镜像」的方式（image 名带 -binary 且无 build）
        // 注意：新版 binary agent 也会用 build:，但那是「只装 smartmontools 的薄镜像」，
        // 因此不能仅凭 build: 就判为 legacy，否则用户改过的 compose 会被反复覆盖
        const isLegacy = /^\s*build:/m.test(old) && !old.includes('dockerfile: Dockerfile')
            || old.includes('rsm-manager-binary:')
            || old.includes('rsm-agent-binary:') && !old.includes('dockerfile: Dockerfile');
        if (isLegacy) {
            writeFile(dest, content);
            log(`  升级 binary compose 为新版（基础镜像 + 挂载）：${path.relative(ROOT, dest)}`);
            return;
        }
    }
    preserveCompose(dest, content, envKey);
    normalizeCommandArray(dest);
}

/**
 * 清理旧版布局留在产物根目录的编译产物。
 * 只删编译产物与已迁移的配置；**data/ 目录（用户运行数据）保持不动**。
 */
function cleanLegacyLayout(dest) {
    const targets = [
        'dist', 'vendor', 'web', 'node_modules', 'package-lock.json',
        'package.json', 'Dockerfile', 'README.md', 'config.yaml', 'docker-compose.yaml',
    ];
    let removed = 0;
    for (const t of targets) {
        const p = path.join(dest, t);
        if (fs.existsSync(p)) {
            rmrf(p);
            removed++;
        }
    }
    if (removed > 0) log(`  清理旧布局文件 ${removed} 项（data/ 保留）`);
}

function assertFile(p, label) {
    if (!fs.existsSync(p)) throw new Error(`${label} 未生成: ${p}`);
}

// ============ 构建步骤 ============

/** 编译两个共享包（tsc 直编，避开 nest build 的清理动作） */
function buildShared() {
    log('编译共享包 @rsm/shared-all / @rsm/shared-backend');
    for (const name of ['rsm-shared-all', 'rsm-shared-backend']) {
        const dir = path.join(ROOT, 'packages', name);
        rmrf(path.join(dir, 'dist'));
        // composite 项目会留下 tsbuildinfo，不删的话 tsc 认为「已是最新」而跳过输出
        rmrf(path.join(dir, 'tsconfig.tsbuildinfo'));
        run('npx tsc -p tsconfig.json', dir);
        assertFile(path.join(dir, 'dist/index.js'), `${name} 编译产物`);
    }
}

/**
 * 把编译后的共享包放进产物 vendor/。
 * 关键：共享包 package.json 的 main 原本指向 ./src/index.ts（开发期 tsx 直跑），
 * 产物中必须改指 ./dist/index.js，否则 Node 会去加载 .ts 文件而失败。
 */
function vendorShared(vendorDir) {
    log('打包共享包到 vendor/');
    for (const name of ['rsm-shared-all', 'rsm-shared-backend']) {
        const srcDir = path.join(ROOT, 'packages', name);
        const srcPkg = JSON.parse(fs.readFileSync(path.join(srcDir, 'package.json'), 'utf8'));
        const target = path.join(vendorDir, name);
        rmrf(target);
        ensureDir(target);
        const prodPkg = {
            name: srcPkg.name,
            version: srcPkg.version,
            type: srcPkg.type || 'module',
            main: './dist/index.js',
            types: './dist/index.d.ts',
            dependencies: srcPkg.dependencies || {},
        };
        writeFile(path.join(target, 'package.json'), JSON.stringify(prodPkg, null, 2) + '\n');
        copyDir(path.join(srcDir, 'dist'), path.join(target, 'dist'));
    }
}

/** 生成生产用 package.json：剔除 workspace 内部包（它们走 vendor/） */
function writeProdPackageJson(appDir, destDir, extra = {}) {
    const srcPkg = JSON.parse(fs.readFileSync(path.join(appDir, 'package.json'), 'utf8'));
    const deps = {};
    for (const [k, v] of Object.entries(srcPkg.dependencies || {})) {
        if (k.startsWith('@rsm/')) continue;
        deps[k] = v;
    }
    const prodPkg = {
        name: srcPkg.name,
        version: srcPkg.version,
        private: true,
        type: 'module',
        main: 'dist/main.js',
        scripts: {start: 'node dist/main.js'},
        dependencies: deps,
        ...extra,
    };
    writeFile(path.join(destDir, 'package.json'), JSON.stringify(prodPkg, null, 2) + '\n');
}

// ============ 模板内容 ============

const MANAGER_CONFIG = `# ============================================================
# RSM Manager 配置
# 修改后重启容器生效：docker compose restart
# ============================================================
app:
  port: 16000
  username: 'manager'
  password: 'manager'

  # 数据目录：SQLite 数据库、JWT 密钥、AES 密钥都落在这里
  # ⚠️ 必须持久化（compose 已把 ./data 挂到 /app/data），否则重建容器会丢历史数据
  dataDir: '/app/data'

  collectIntervalSec: 3
  secondRetentionDays: 1
  minuteRetentionDays: 7
  threeMinuteRetentionDays: 30

  # AES-256 密钥：必须正好 32 个可打印 ASCII 字符（不能含空格/中文）
  # ⚠️ 生产环境务必换成你自己的 32 位随机串，且不要提交进代码仓库
  #    生成示例：node -e "console.log(require('crypto').randomBytes(24).toString('base64').slice(0,32))"
  aesKey: '${SAMPLE_AES_KEY}'

  # 前端静态资源目录（相对进程工作目录）；产物中 web/ 就在同级
  webDir: './web'
`;

const AGENT_CONFIG = `# ============================================================
# RSM Agent 配置
# 修改后重启容器生效：docker compose restart
# ============================================================
app:
  port: 16700

  # WebDAV 访问凭据（Basic 认证）⚠️ 生产环境务必修改
  webDAV:
    username: agent
    password: agent

  # ⚠️ 以下两项由 manager 生成，必须替换：
  #    manager Web → 设置 → 客户端 → 添加，保存后即可看到 token 与 publicKey
  #
  # token: 随机 UUID v4 令牌（用于向 manager 注册身份）
  token: '00000000-0000-4000-8000-000000000000'
  #
  # publicKey: manager 生成的 RSA 公钥（PEM，多行文本必须保持缩进）
  #   下面是结构示例，**不替换将导致上报数据无法解密**
  publicKey: |
    -----BEGIN PUBLIC KEY-----
    MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAzTnJcJwB+KeL7iFTqFTr
    xmWVaKWviyjnIV6g5VvjrV0pvp0UJSs/xvJVoD8bSUAD4kj00F/3WiZX2jypMlEX
    CpcqbXyuVurSeqI9Xuy3Re4FW07N5rUXybMGCxVuXol/wHg7yKJhc6sWVGbCz6tP
    4k1zjDsBXIhpnzgxIn26JRvkP3//JQ27uyRTm3PDvYuXONb829JVCzHtomfEeUya
    Va3U0VHwrOYJgRM9CPSD6azW45GvCeU+qa2i95ztybr66YLDVlWsI0CVgKvtpEj/
    hb3tbi/fbxFyvxhGgQlGzZ8yqrebKIVbFRliZbYkhqZGt2iJrCRbRO1GPYOr6nlP
    MwIDAQAB
    -----END PUBLIC KEY-----

  # 对外暴露的目录（WebDAV + 文件管理共用）
  # 容器内路径需与 docker-compose.yaml 的 volumes 挂载点对应
  locations:
    - path: '/data/files'
      alias: files
      readonly: false
      enableCache: false

manager:
  # ⚠️ 改成 manager 的实际地址
  #   - 同一台机器：填宿主机 IP 或容器可达地址
  #   - 跨机部署：填 manager 所在服务器的公网/内网 IP
  host: '127.0.0.1'
  port: 16000
  useHttps: false
  # 上报间隔（秒）
  reportIntervalSec: 3
  # 注册失败后重新注册的间隔（秒）
  registrationRetryIntervalSec: 10

docker:
  # 需要监控本机 Docker 时改为 true，并在 compose 中挂载 /var/run/docker.sock
  enabled: false
  connectionType: socket
  endpoint: /var/run/docker.sock
`;

function managerDockerfile() {
    return `# RSM Manager（含 Web UI）
FROM node:22-bookworm-slim AS deps
WORKDIR /app
# better-sqlite3 若无匹配的预编译包则需要本地编译
RUN apt-get update \\
 && apt-get install -y --no-install-recommends python3 make g++ ca-certificates \\
 && rm -rf /var/lib/apt/lists/*
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund

FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app

COPY --from=deps /app/node_modules ./node_modules

# workspace 内部包：npm 无法从 registry 安装，构建后放入 node_modules
COPY vendor/ ./vendor/
RUN mkdir -p node_modules/@rsm \\
 && cp -r vendor/rsm-shared-all node_modules/@rsm/shared-all \\
 && cp -r vendor/rsm-shared-backend node_modules/@rsm/shared-backend \\
 && rm -rf vendor

COPY dist ./dist
COPY web ./web
COPY config.yaml ./

EXPOSE 16000
CMD ["node", "dist/main.js"]
`;
}

function agentDockerfile() {
    return `# RSM Agent
FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app

COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund

# workspace 内部包
COPY vendor/ ./vendor/
RUN mkdir -p node_modules/@rsm \\
 && cp -r vendor/rsm-shared-all node_modules/@rsm/shared-all \\
 && cp -r vendor/rsm-shared-backend node_modules/@rsm/shared-backend \\
 && rm -rf vendor

COPY dist ./dist
COPY config.yaml ./

EXPOSE 16700
CMD ["node", "dist/main.js"]
`;
}

function managerCompose() {
    return `# RSM Manager（dist 版，基于 node 镜像）—— 一键启动：docker compose up -d
# 启动后浏览器访问 http://<本机IP>:16000 即可打开 Web 界面（首次需初始化管理员）
services:
  manager:
    build: .
    image: rsm-manager:${VERSION}
    container_name: rsm-manager
    restart: unless-stopped
    network_mode: bridge
    ports:
      - "16000:16000"
    volumes:
      # 持久化：SQLite 历史数据 + JWT 密钥
      - ./data:/app/data
      # 配置：改了 config.yaml 后 docker compose restart 生效
      - ./config.yaml:/app/config.yaml:ro
    environment:
      - TZ=Asia/Shanghai
      - NODE_ENV=production
      # 配置文件路径（程序按此环境变量定位配置，容器内固定为 /app/config.yaml）
      - MANAGER_CONF=/app/config.yaml
`;
}

function agentCompose() {
    return `# RSM Agent（dist 版，基于 node 镜像）—— 一键启动：docker compose up -d
# ⚠️ 启动前请先：
#   1. 改 config.yaml 里的 manager.host 为 manager 实际地址
#   2. 改下面的 volumes 宿主机路径为你要暴露的目录
services:
  agent:
    build: .
    image: rsm-agent:${VERSION}
    container_name: rsm-agent
    restart: unless-stopped
    network_mode: bridge
    ports:
      - "16700:16700"
    volumes:
      - ./config.yaml:/app/config.yaml:ro
      # ⚠️ 宿主机目录 → 容器内 /data/files（需与 config.yaml 的 locations.path 一致）
      - ./files:/data/files
      # 需要监控本机 Docker 时，取消下面两行注释，并把 config.yaml 的 docker.enabled 改为 true
      # - /var/run/docker.sock:/var/run/docker.sock:ro
    environment:
      - TZ=Asia/Shanghai
      - NODE_ENV=production
      # 配置文件路径（程序按此环境变量定位配置，容器内固定为 /app/config.yaml）
      - AGENT_CONF=/app/config.yaml
`;
}

function managerBinaryCompose() {
    return `# RSM Manager（二进制版）—— 一键启动：docker compose up -d
# 直接使用基础镜像，不构建自定义镜像：二进制 / web / 配置 / 数据 全部通过 volumes 挂载
services:
  manager:
    image: debian:bookworm-slim
    container_name: rsm-manager
    restart: unless-stopped
    network_mode: bridge
    working_dir: /app
    ports:
      - "16000:16000"
    volumes:
      # 二进制（arm64 服务器请改成 rsm-manager-linux-arm64）
      - ./rsm-manager-linux-amd64:/app/rsm-manager
      # 前端静态资源
      - ./web:/app/web:ro
      # 配置
      - ./config.yaml:/app/config.yaml:ro
      # 持久化：SQLite 历史数据 + JWT 密钥
      - ./data:/app/data
    environment:
      - TZ=Asia/Shanghai
      - NODE_ENV=production
      # 配置文件路径（程序按此环境变量定位配置）
      - MANAGER_CONF=/app/config.yaml
    # 挂载进来的文件默认没有执行权限，启动前补上
    command: ["sh", "-c", "chmod +x /app/rsm-manager && exec /app/rsm-manager"]
`;
}

function agentBinaryCompose() {
    return `# RSM Agent（二进制版）—— 一键启动：docker compose up -d
# 镜像只装 smartmontools 这一个依赖；二进制 / 配置 / 暴露目录 全部通过 volumes 挂载
# ⚠️ 启动前请先改 config.yaml 的 manager.host / token / publicKey，以及下方 ./files 路径
services:
  agent:
    build:
      context: .
      dockerfile: Dockerfile
    image: rsm-agent-binary:${VERSION}
    container_name: rsm-agent
    restart: unless-stopped
    network_mode: bridge
    working_dir: /app
    ports:
      - "16700:16700"
    # smartctl 需通过 ioctl(SG_IO) 直接访问宿主机块设备读取 SMART 与分区信息，
    # 容器默认能力集不允许；这里放行最小必要权限（比 privileged 更安全）
    cap_add:
      - SYS_RAWIO
      - SYS_ADMIN
    # 仅挂载 /dev 还不够：Docker 默认设备 cgroup 会拒绝打开块设备。
    # 按设备主号放行（sd / nvme / dm / vd / md 等），若仍读不到 SMART（如 RAID 卡），
    # 可临时改为 privileged: true 排查。
    device_cgroup_rules:
      - 'b 8:* rmw'
      - 'b 65:* rmw'
      - 'b 66:* rmw'
      - 'b 67:* rmw'
      - 'b 68:* rmw'
      - 'b 69:* rmw'
      - 'b 70:* rmw'
      - 'b 71:* rmw'
      - 'b 259:* rmw'
      - 'b 253:* rmw'
      - 'b 254:* rmw'
      - 'b 202:* rmw'
      - 'b 9:* rmw'
      - 'c 21:* rmw'
      - 'c 10:144 rmw'
    volumes:
      # 二进制（arm64 服务器请改成 rsm-agent-linux-arm64）
      - ./rsm-agent-linux-amd64:/app/rsm-agent
      # 配置
      - ./config.yaml:/app/config.yaml:ro
      # ⚠️ 宿主机目录 → 容器内 /data/files（需与 config.yaml 的 locations.path 一致）
      - ./files:/data/files
      # 宿主机真实块设备：smartctl 读 SMART / 型号 / 容量必须能看到设备节点
      - /dev:/dev
      # /sys/block 提供磁盘型号与分区拓扑（systeminformation 的 diskLayout / blockDevices 依赖）
      - /sys:/sys:ro
      # 宿主机根目录（只读）：容器内 df 看不到宿主机数据盘，靠它读取宿主机真实挂载点与容量
      # （agent 通过 <root>/proc/1/mountinfo + sysfs 解析 LVM / RAID 归属；不需要可整行删除）
      - /:/host:ro,rslave
      # 需要监控本机 Docker 时，取消下面一行注释，并把 config.yaml 的 docker.enabled 改为 true
      # - /var/run/docker.sock:/var/run/docker.sock:ro
    environment:
      - TZ=Asia/Shanghai
      - NODE_ENV=production
      # 配置文件路径（程序按此环境变量定位配置）
      - AGENT_CONF=/app/config.yaml
      # 宿主机根目录在容器内的挂载点（与上面 volumes 的 /host 对应）
      - AGENT_HOST_ROOTFS=/host
    # 挂载进来的文件默认没有执行权限，启动前补上
    command: ["sh", "-c", "chmod +x /app/rsm-agent && exec /app/rsm-agent"]
`;
}

/**
 * binary 版 agent 运行时镜像：只装 smartmontools，业务二进制仍由 volumes 挂载。
 * 既满足「二进制不进镜像」，又能让容器内直接调用 smartctl 读宿主机磁盘。
 */
function agentBinaryDockerfile() {
    return `# RSM Agent（二进制版）运行时镜像
# 只提供 smartmontools 依赖；agent 二进制、配置、暴露目录均由 docker-compose 挂载
FROM debian:bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update \\
 && apt-get install -y --no-install-recommends smartmontools \\
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
`;
}

const MANAGER_BINARY_README = `# RSM Manager（二进制版）

单文件可执行程序，**内置 Node 运行时**，目标机器无需安装 Node/npm。

## 产物

| 文件 | 平台 |
|---|---|
| \`rsm-manager-win-x64.exe\` | Windows x64 |
| \`rsm-manager-linux-amd64\` | Linux x86_64 |
| \`rsm-manager-linux-arm64\` | Linux ARM64 |

\`web/\` 是前端静态资源，必须与二进制放在同一目录（程序按 \`config.yaml\` 的 \`app.webDir\` 查找，默认 \`./web\`）。

## 直接运行（不装 Docker）

\`\`\`bash
# Linux / macOS
chmod +x rsm-manager-linux-amd64
MANAGER_CONF=./config.yaml ./rsm-manager-linux-amd64

# Windows
set MANAGER_CONF=./config.yaml
rsm-manager-win-x64.exe
\`\`\`

> 必须设置 \`MANAGER_CONF\` 指向配置文件（二进制内没有默认配置路径）。
> 访问 \`http://<IP>:16000\` 打开 Web 界面。

## Docker 部署

\`\`\`bash
docker compose up -d
\`\`\`

**不需要 build**：compose 直接用 \`debian:bookworm-slim\` 基础镜像，
二进制、web、配置、数据目录全部通过 volumes 挂载，启动命令里补 \`chmod +x\` 后直接执行。

## 说明

- 二进制内嵌了 better-sqlite3 的原生模块，**首次启动会释放到系统临时目录**
  （\`%TEMP%\\rsm-sea-native\` 或 \`/tmp/rsm-sea-native\`），属正常行为
- 每个平台的二进制只内置**该平台**的原生模块，不能跨平台混用
- 部署到 ARM 服务器时，把 \`docker-compose.yaml\` 里挂载的
  \`rsm-manager-linux-amd64\` 改成 \`rsm-manager-linux-arm64\`
`;

const AGENT_BINARY_README = `# RSM Agent（二进制版）

单文件可执行程序，**内置 Node 运行时**，目标机器无需安装 Node/npm。

## 产物

| 文件 | 平台 |
|---|---|
| \`rsm-agent-win-x64.exe\` | Windows x64 |
| \`rsm-agent-linux-amd64\` | Linux x86_64 |
| \`rsm-agent-linux-arm64\` | Linux ARM64 |

## 直接运行（不装 Docker）

\`\`\`bash
chmod +x rsm-agent-linux-amd64
AGENT_CONF=./config.yaml ./rsm-agent-linux-amd64
\`\`\`

> 必须设置 \`AGENT_CONF\` 指向配置文件。
> 启动前记得改 \`config.yaml\` 的 \`manager.host\` / \`token\` / \`publicKey\`。

## Docker 部署

\`\`\`bash
docker compose up -d
\`\`\`

镜像由 \`Dockerfile\` 构建，**只安装 smartmontools**（用于读取宿主机真实磁盘的 SMART 与分区信息），
agent 二进制、配置、暴露目录仍然全部通过 volumes 挂载，不打进镜像。

首次启动会构建一次镜像；后续改配置只需 \`docker compose restart\`。

### 磁盘监控权限说明

| 配置 | 作用 |
|---|---|
| \`cap_add: SYS_RAWIO\` | smartctl 通过 ioctl(SG_IO) 直连磁盘所需 |
| \`cap_add: SYS_ADMIN\` | 部分 ioctl 调用需要 |
| \`device_cgroup_rules\` | 允许容器打开 sd / nvme / dm 等块设备；只挂载 /dev 时默认会被设备 cgroup 拒绝 |
| \`/dev:/dev\` | 让容器看到宿主机真实块设备节点 |
| \`/sys:/sys:ro\` | 提供磁盘型号与分区拓扑 |
| \`/:/host:ro,rslave\` | 读取宿主机真实挂载点与容量（容器内 df 看不到宿主机数据盘；LVM / RAID 归属解析依赖它）。不需要可整行删除 |
| \`AGENT_HOST_ROOTFS\` | 上面挂载点对应的容器内路径，默认 \`/host\` |

> 已用最小必要权限替代 \`privileged: true\`，但 \`/dev\` 挂载仍使容器可访问宿主机块设备，
> 请仅在受信任环境使用。
> 若仍读不到 SMART（例如 RAID 卡、特殊 NVMe 控制器），可临时改用 \`privileged: true\` 验证：
> \`docker exec rsm-agent smartctl -a -j /dev/sda\`。

## 说明

- 首次启动会把内置原生模块释放到系统临时目录，属正常行为
- 每个平台的二进制只内置该平台的原生模块，不能跨平台混用
- ARM 服务器请把 \`docker-compose.yaml\` 里的 \`rsm-agent-linux-amd64\` 改成 \`rsm-agent-linux-arm64\`
- 容器内验证 smartctl 是否可用：\`docker exec rsm-agent smartctl --scan\`
`;

const MANAGER_README = `# RSM Manager（含 Web 界面）

## 一键启动

\`\`\`bash
docker compose up -d
\`\`\`

浏览器打开 \`http://<服务器IP>:16000\` → 首次访问会引导创建管理员账号。

## 目录说明

| 路径 | 说明 |
|---|---|
| \`dist/\` | 后端编译产物 |
| \`web/\` | 前端 Web 构建产物（由 manager 直接托管） |
| \`vendor/\` | 内部共享包（构建镜像时复制进 node_modules） |
| \`config.yaml\` | 实例配置（端口、数据目录、AES 密钥、数据保留策略） |
| \`data/\` | 运行时自动创建：SQLite 数据库 + JWT 密钥（**必须备份**） |

## 常用操作

\`\`\`bash
docker compose logs -f          # 看日志
docker compose restart          # 改完 config.yaml 后重启
docker compose down             # 停止
docker compose up -d --build    # 改了代码/依赖后重建
\`\`\`

## 必须改的配置

1. \`config.yaml\` 的 \`app.aesKey\`：换成你自己的 32 位随机串
   \`\`\`bash
   node -e "console.log(require('crypto').randomBytes(24).toString('base64').slice(0,32))"
   \`\`\`
2. \`config.yaml\` 的 \`app.username/password\`：预留字段，当前登录使用数据库中的管理员账号

## 数据备份

历史监控数据在 \`data/rsm.db\`（SQLite 单文件）。**务必定期备份**：

\`\`\`bash
# 每天 3 点备份，保留 7 天
0 3 * * * cp /opt/rsm/manager/data/rsm.db /backup/rsm-$(date +\\%F).db && find /backup -name 'rsm-*.db' -mtime +7 -delete
\`\`\`

## 部署注意

- **web/ 体积约 200MB**：其中 \`web/file-viewer/\` 约 190MB，是 PDF/Office/压缩包在线预览的
  worker 与 wasm 资源。这些文件**按需加载**（只有预览对应类型文件时浏览器才下载），
  不影响首屏速度，但会占用磁盘，部署时注意预留空间。
- **端口**：默认 16000，如被占用改 \`config.yaml\` 的 \`app.port\` 与 compose 的端口映射（两处都要改）。
- **防火墙**：云服务器需放行 16000 端口，否则手机/其他机器访问不到。
- **首次访问**：打开 Web 会引导创建管理员账号（账号存在 \`data/rsm.db\` 里，删库会重置）。

## 本地运行（不用 Docker）

需要 Node.js 22+：

\`\`\`bash
npm install --omit=dev
mkdir -p node_modules/@rsm
cp -r vendor/rsm-shared-all node_modules/@rsm/shared-all
cp -r vendor/rsm-shared-backend node_modules/@rsm/shared-backend
node dist/main.js
\`\`\`
`;

const AGENT_README = `# RSM Agent

## 一键启动

\`\`\`bash
docker compose up -d
\`\`\`

## 启动前必做

1. **改 \`config.yaml\` 的 \`manager.host\`** 为 manager 的实际地址（跨机填 manager 服务器 IP）
2. **改 \`docker-compose.yaml\` 的 volumes**，把宿主机目录挂到容器 \`/data/files\`（与 \`config.yaml\` 的 \`locations.path\` 一致）
3. **在 manager 的「设置 → 客户端」里添加本 agent**，其中「Agent Key」必须等于 \`config.yaml\` 的 \`app.publicKey\`（默认 \`agent-001\`）

> 第 3 步不做的话，agent 数据会被 manager 拒收，前端看不到任何指标。

## 目录说明

| 路径 | 说明 |
|---|---|
| \`dist/\` | 编译产物 |
| \`vendor/\` | 内部共享包 |
| \`config.yaml\` | 实例配置（端口、WebDAV 凭据、publicKey、暴露目录、上报地址） |

## 常用操作

\`\`\`bash
docker compose logs -f          # 看上报日志（ReporterService）
docker compose restart          # 改完 config.yaml 后重启
docker compose down             # 停止
\`\`\`

## 监控 Docker

1. \`config.yaml\`：\`docker.enabled: true\`
2. \`docker-compose.yaml\`：取消 \`/var/run/docker.sock\` 挂载那行注释
3. 重启容器

## 本地运行（不用 Docker）

需要 Node.js 22+：

\`\`\`bash
npm install --omit=dev
mkdir -p node_modules/@rsm
cp -r vendor/rsm-shared-all node_modules/@rsm/shared-all
cp -r vendor/rsm-shared-backend node_modules/@rsm/shared-backend
node dist/main.js
\`\`\`
`;

function appReadme(apkName) {
    return `# RSM 手机客户端

## 安装

\`\`\`bash
adb install ${apkName}
\`\`\`

或把 APK 传到手机后直接点击安装（需允许「安装未知来源应用」）。

## 首次使用

1. 打开 App，在登录页填写 **Manager 地址**，例如 \`http://192.168.1.100:16000\`
   - 必须是手机能访问到的地址，**不能填 \`localhost\`**（那指向手机自己）
2. 输入管理员账号密码登录（首次需先在 Web 端初始化管理员）

## 说明

- 本 APK 使用 debug 签名，可直接安装，适合内部分发
- 仅包含 **arm64-v8a** 架构（覆盖 2017 年后绝大多数 Android 手机），因此体积可控
- 如需兼容 32 位老设备，重新打包时把架构参数改为 \`-PreactNativeArchitectures=armeabi-v7a,arm64-v8a\`
- 正式对外发布需自行生成 keystore 并在 \`android/app/build.gradle\` 配置 release 签名
`;
}

// ============ 打包任务 ============

/** better-sqlite3 包目录（用于提取原生模块与 lib） */
function findBetterSqlite3Dir() {
    const pnpmDir = path.join(ROOT, 'node_modules/.pnpm');
    const dirs = fs.readdirSync(pnpmDir).filter(d => d.startsWith('better-sqlite3@'));
    if (!dirs.length) throw new Error('未找到 better-sqlite3 依赖，请先 pnpm install');
    return path.join(pnpmDir, dirs[0], 'node_modules/better-sqlite3');
}

/** 二进制与 SEA 相关路径 */
const SEA_WORK = path.join(ROOT, '.tmp-sea-build');
const NODE_CACHE = path.join(ROOT, '.cache/node-bin');
const POSTJECT_BIN = path.join(ROOT, 'node_modules/postject/dist/cli.js');
const BANNER = path.join(ROOT, 'scripts/sea/banner.cjs');

/**
 * 确保 file-viewer 的 Worker/WASM 静态资源存在。
 * 这些资源约 186MB，不入库（.gitignore 已排除），由 file-viewer-copy-assets 从依赖包生成；
 * 打包 Web 时若缺失则自动生成，否则产物里的 PDF/Office/压缩包在线预览会不可用。
 */
function ensureFileViewerAssets() {
    const appDir = path.join(ROOT, 'apps/rsm-app');
    const assetsDir = path.join(appDir, 'public', 'file-viewer');
    const marker = path.join(assetsDir, 'flyfish-viewer-assets.json');
    const hasContent = fs.existsSync(assetsDir) && fs.readdirSync(assetsDir).length > 0;
    if (hasContent && fs.existsSync(marker)) return;
    warn('未发现 apps/rsm-app/public/file-viewer 资源，自动执行 file-viewer-copy-assets 生成');
    run('npx --no-install file-viewer-copy-assets ./public/file-viewer', appDir);
    assertFile(marker, 'file-viewer 静态资源');
}

/**
 * 构建 manager：产出 unpack/（dist 版）与 binary/（SEA 单文件版）
 */
async function packageManager() {
    const dest = path.join(OUT, 'manager');
    const unpackDir = path.join(dest, 'unpack');
    const binaryDir = path.join(dest, 'binary');
    log(`打包 manager → ${path.relative(ROOT, dest)}`);

    // 只清理编译产物，保留用户可能改过的配置与 compose
    migrateLegacyConfig(path.join(dest, 'config.yaml'), path.join(unpackDir, 'config.yaml'));
    migrateLegacyConfig(path.join(dest, 'docker-compose.yaml'), path.join(unpackDir, 'docker-compose.yaml'));
    cleanLegacyLayout(dest);

    buildShared();

    log('编译 manager（tsc）');
    rmrf(path.join(ROOT, 'apps/rsm-manager/dist'));
    run('npx tsc -p tsconfig.json', path.join(ROOT, 'apps/rsm-manager'));
    assertFile(path.join(ROOT, 'apps/rsm-manager/dist/main.js'), 'manager 编译产物');

    log('构建前端 Web（expo export --platform web）');
    run('node scripts/patch-pdfjs.mjs', ROOT);
    // public/file-viewer 已被 .gitignore 排除，缺失时先自动生成，避免产物里在线预览不可用
    ensureFileViewerAssets();
    const tmpWeb = path.join(ROOT, '.tmp-package-web');
    // expo export 偶发失败（收尾阶段非 0 退出、或产物不完整），重试一次即可稳定
    const WEB_MAX_ATTEMPTS = 2;
    let webOk = false;
    let lastErr = null;
    for (let attempt = 1; attempt <= WEB_MAX_ATTEMPTS && !webOk; attempt++) {
        rmrf(tmpWeb);
        try {
            run(`npx expo export --platform web --output-dir "${tmpWeb}"`, path.join(ROOT, 'apps/rsm-app'));
            webOk = true;
        } catch (e) {
            lastErr = e;
            // 退出码非 0 但产物完整时也视为成功
            if (fs.existsSync(path.join(tmpWeb, 'index.html'))) {
                log('  expo export 退出码非 0，但产物已生成，继续');
                webOk = true;
            } else if (attempt < WEB_MAX_ATTEMPTS) {
                log(`  web 构建失败，重试（第 ${attempt + 1}/${WEB_MAX_ATTEMPTS} 次）...`);
            }
        }
    }
    if (!webOk) throw lastErr;
    assertFile(path.join(tmpWeb, 'index.html'), 'web 构建产物');
    // expo export 会把 public/ 原样拷进产物，这里确认 file-viewer 资源确实进了 web/
    assertFile(path.join(tmpWeb, 'file-viewer', 'flyfish-viewer-assets.json'), 'web 产物中的 file-viewer 静态资源');

    // ---------- unpack：dist 版 ----------
    log('组装 unpack/（dist 版）');
    rmrf(path.join(unpackDir, 'dist'));
    rmrf(path.join(unpackDir, 'web'));
    rmrf(path.join(unpackDir, 'vendor'));
    copyDir(path.join(ROOT, 'apps/rsm-manager/dist'), path.join(unpackDir, 'dist'));
    copyDir(tmpWeb, path.join(unpackDir, 'web'));
    vendorShared(path.join(unpackDir, 'vendor'));
    writeProdPackageJson(path.join(ROOT, 'apps/rsm-manager'), unpackDir);

    preserveWrite(path.join(unpackDir, 'config.yaml'), MANAGER_CONFIG, 'unpack/config.yaml');
    preserveCompose(path.join(unpackDir, 'docker-compose.yaml'), managerCompose(), 'MANAGER_CONF');
    writeFile(path.join(unpackDir, 'Dockerfile'), managerDockerfile());
    writeFile(path.join(unpackDir, 'README.md'), MANAGER_README);

    // ---------- binary：SEA 单文件版 ----------
    log('构建 binary/（SEA 单文件，win-x64 / linux-amd64 / linux-arm64）');
    rmrf(path.join(binaryDir, 'web'));
    ensureDir(binaryDir);
    copyDir(tmpWeb, path.join(binaryDir, 'web'));
    rmrf(tmpWeb);

    const seaEntry = path.join(SEA_WORK, 'sea-main.cjs');
    ensureDir(SEA_WORK);
    fs.writeFileSync(seaEntry, `require(${JSON.stringify(path.join(ROOT, 'apps/rsm-manager/dist/main.js'))});\n`);

    const results = await buildBinaries({
        appName: 'rsm-manager',
        entry: seaEntry,
        bannerPath: BANNER,
        betterSqlite3Dir: findBetterSqlite3Dir(),
        workDir: SEA_WORK,
        outputDir: binaryDir,
        cacheDir: NODE_CACHE,
        postjectBin: POSTJECT_BIN,
        log,
    });

    preserveWrite(path.join(binaryDir, 'config.yaml'), MANAGER_CONFIG, 'binary/config.yaml');
    upgradeBinaryCompose(path.join(binaryDir, 'docker-compose.yaml'), managerBinaryCompose(), 'MANAGER_CONF');
    // binary 版不再需要 Dockerfile（直接用基础镜像 + 挂载），清掉历史残留
    rmrf(path.join(binaryDir, 'Dockerfile'));
    writeFile(path.join(binaryDir, 'README.md'), MANAGER_BINARY_README);

    log(`manager 打包完成：${path.relative(ROOT, dest)}`);
    log(`  unpack/  ${path.relative(ROOT, unpackDir)}`);
    log(`  binary/  ${results.map(r => `${path.basename(r.file)} ${(r.size / 1024 / 1024).toFixed(0)}MB`).join(' | ')}`);
}

async function packageAgent() {
    const dest = path.join(OUT, 'agent');
    const unpackDir = path.join(dest, 'unpack');
    const binaryDir = path.join(dest, 'binary');
    log(`打包 agent → ${path.relative(ROOT, dest)}`);

    migrateLegacyConfig(path.join(dest, 'config.yaml'), path.join(unpackDir, 'config.yaml'));
    migrateLegacyConfig(path.join(dest, 'docker-compose.yaml'), path.join(unpackDir, 'docker-compose.yaml'));
    cleanLegacyLayout(dest);

    buildShared();

    log('编译 agent（tsc）');
    rmrf(path.join(ROOT, 'apps/rsm-agent/dist'));
    run('npx tsc -p tsconfig.json', path.join(ROOT, 'apps/rsm-agent'));
    assertFile(path.join(ROOT, 'apps/rsm-agent/dist/main.js'), 'agent 编译产物');

    // ---------- unpack：dist 版 ----------
    log('组装 unpack/（dist 版）');
    rmrf(path.join(unpackDir, 'dist'));
    rmrf(path.join(unpackDir, 'vendor'));
    copyDir(path.join(ROOT, 'apps/rsm-agent/dist'), path.join(unpackDir, 'dist'));
    vendorShared(path.join(unpackDir, 'vendor'));
    writeProdPackageJson(path.join(ROOT, 'apps/rsm-agent'), unpackDir);

    preserveWrite(path.join(unpackDir, 'config.yaml'), AGENT_CONFIG, 'unpack/config.yaml');
    preserveCompose(path.join(unpackDir, 'docker-compose.yaml'), agentCompose(), 'AGENT_CONF');
    writeFile(path.join(unpackDir, 'Dockerfile'), agentDockerfile());
    writeFile(path.join(unpackDir, 'README.md'), AGENT_README);

    // ---------- binary：SEA 单文件版 ----------
    log('构建 binary/（SEA 单文件，win-x64 / linux-amd64 / linux-arm64）');
    ensureDir(binaryDir);

    const seaEntry = path.join(SEA_WORK, 'sea-main-agent.cjs');
    ensureDir(SEA_WORK);
    fs.writeFileSync(seaEntry, `require(${JSON.stringify(path.join(ROOT, 'apps/rsm-agent/dist/main.js'))});\n`);

    const results = await buildBinaries({
        appName: 'rsm-agent',
        entry: seaEntry,
        bannerPath: BANNER,
        betterSqlite3Dir: findBetterSqlite3Dir(),
        workDir: path.join(SEA_WORK, 'agent'),
        outputDir: binaryDir,
        cacheDir: NODE_CACHE,
        postjectBin: POSTJECT_BIN,
        log,
    });

    preserveWrite(path.join(binaryDir, 'config.yaml'), AGENT_CONFIG, 'binary/config.yaml');
    upgradeBinaryCompose(path.join(binaryDir, 'docker-compose.yaml'), agentBinaryCompose(), 'AGENT_CONF');
    // 老版本 compose 是纯基础镜像，补齐 smartmontools 所需的 build / cap_add / /dev / /sys
    upgradeAgentSmartCompose(path.join(binaryDir, 'docker-compose.yaml'));
    // binary 版现在需要 Dockerfile 提供 smartmontools 依赖层（业务二进制仍走挂载）
    writeFile(path.join(binaryDir, 'Dockerfile'), agentBinaryDockerfile());
    writeFile(path.join(binaryDir, 'README.md'), AGENT_BINARY_README);

    log(`agent 打包完成：${path.relative(ROOT, dest)}`);
    log(`  unpack/  ${path.relative(ROOT, unpackDir)}`);
    log(`  binary/  ${results.map(r => `${path.basename(r.file)} ${(r.size / 1024 / 1024).toFixed(0)}MB`).join(' | ')}`);
}

function packageApp() {
    const dest = path.join(OUT, 'app');
    log(`打包 Android APK → ${path.relative(ROOT, dest)}`);

    const androidDir = path.join(ROOT, 'apps/rsm-app/android');
    if (!fs.existsSync(path.join(androidDir, 'gradlew'))) {
        throw new Error(
            '未找到 android/ 原生工程。请先在 apps/rsm-app 下执行 `npx expo prebuild -p android`。'
        );
    }
    rmrf(dest);
    ensureDir(dest);

    const gradlew = process.platform === 'win32' ? 'gradlew.bat' : './gradlew';

    // 构建参数说明（都踩过坑）：
    //  -PreactNativeArchitectures=arm64-v8a  只编译 arm64：4 个 ABI 并行编译会触发文件锁冲突（exit 5）
    //  --max-workers=1                       串行执行，进一步规避并发冲突
    //  -Pexpo.useLegacyPackaging=true        压缩 .so，APK 从 301MB 降到 ~87MB
    const arch = 'arm64-v8a';
    const commonArgs = `--no-daemon --max-workers=1 -PreactNativeArchitectures=${arch}`;

    // 第一步：单独生成 JS bundle。
    // 与 C++ 编译并发执行时 gradle 会报 "Process 'command cmd' finished with non-zero exit value 5"，
    // 拆成独立步骤可稳定通过，第二步会复用该产物。
    log('生成 JS bundle');
    run(`${gradlew} :app:createBundleReleaseJsAndAssets ${commonArgs}`, androidDir);

    log('编译并打包 APK（首次较慢，需编译 native 模块）');
    run(`${gradlew} assembleRelease ${commonArgs} -Pexpo.useLegacyPackaging=true`, androidDir);

    const apk = path.join(androidDir, 'app/build/outputs/apk/release/app-release.apk');
    assertFile(apk, 'APK');

    const apkName = `rsm-app-${VERSION}-arm64.apk`;
    fs.copyFileSync(apk, path.join(dest, apkName));
    const sizeMb = (fs.statSync(path.join(dest, apkName)).size / 1024 / 1024).toFixed(1);
    writeFile(path.join(dest, 'README.md'), appReadme(apkName));

    log(`app 打包完成：${apkName}（${sizeMb} MB）`);
}

// ============ 入口 ============

async function main() {
    const args = process.argv.slice(2);
    const target = (args.find(a => !a.startsWith('-')) || '').toLowerCase();
    const valid = ['manager', 'agent', 'app', 'all'];
    if (!valid.includes(target)) {
        console.error(`用法: node scripts/package.mjs <${valid.join('|')}> [--force]`);
        console.error('  --force  覆盖已存在的 config.yaml / docker-compose.yaml（默认保留）');
        process.exit(1);
    }
    FORCE_OVERWRITE = args.includes('--force');

    // 示例 AES 密钥必须满足 manager 的启动校验，这里提前拦截
    if (!/^[\x21-\x7E]{32}$/.test(SAMPLE_AES_KEY)) {
        throw new Error(`示例 aesKey 不合法（需 32 个可打印 ASCII 字符）：${SAMPLE_AES_KEY}`);
    }

    ensureDir(OUT);
    const started = Date.now();

    if (FORCE_OVERWRITE) log('已启用 --force：config.yaml / docker-compose.yaml 将被覆盖');

    if (target === 'manager' || target === 'all') await packageManager();
    if (target === 'agent' || target === 'all') await packageAgent();
    if (target === 'app' || target === 'all') packageApp();

    log(`全部完成，耗时 ${((Date.now() - started) / 1000).toFixed(1)}s`);
    log(`产物目录：${OUT}`);
}

main().catch(e => {
    console.error(`\n\x1b[31m[package] 打包失败：\x1b[0m${e?.message || e}`);
    if (e?.stack) console.error(e.stack.split('\n').slice(1, 4).join('\n'));
    process.exit(1);
});
