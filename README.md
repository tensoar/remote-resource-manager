# RSM 远程资源管理器

一套自托管的服务器监控与文件管理系统。在目标机器装一个轻量 agent，就能在浏览器或手机 App 上查看 CPU/内存/磁盘/网络/Docker 的实时曲线与历史数据，并直接浏览、预览、上传、下载该机器上的文件。

**为什么自建**：不依赖云厂商 Agent，数据全在自己手里；单台服务器即可运行，无外部依赖。

---

## 目录

- [功能说明](#功能说明)
- [架构](#架构)
- [开发环境需求](#开发环境需求)
- [如何启动](#如何启动)
- [如何打包部署](#如何打包部署)
- [开发注意事项（踩坑清单）](#开发注意事项踩坑清单)
- [目录结构](#目录结构)
- [接口速查](#接口速查)
- [常见问题](#常见问题)

---

## 功能说明

### 资源监控

| 模块 | 采集内容 |
|---|---|
| **CPU** | 总使用率、每核心使用率、用户/系统/空闲/Nice/中断 分解、频率、温度、物理/逻辑核心数 |
| **内存** | 总容量、已用、活跃、缓存、可用、Swap；每条内存条的厂商/类型/频率 |
| **磁盘** | 各挂载点使用率、读写速率；块设备型号/容量/文件系统 |
| **网络** | 各网卡收发速率与累计流量 |
| **Docker** | 服务概览、容器列表与资源占用（可选，需挂载 socket） |
| **系统** | 发行版、内核、架构、主机名、主板、BIOS、序列号、虚拟化 |

- 实时数据：agent 每 3 秒上送一次，前端 3 秒轮询
- 历史数据：秒级保留 1 天、分钟级 7 天、3 分钟级 30 天（可配置）
- 曲线图：标准坐标轴 + 鼠标悬停显示数值 + 单行可滚动图例

### 文件管理

- 目录浏览、面包屑导航（超宽自动滚到当前层级）
- 在线预览：图片、文本、PDF、Office、压缩包（Web 端基于 file-viewer）
- 移动端：图片/文本内嵌预览，其余调用系统应用打开；单独的「分享」入口
- 上传、下载、重命名、删除、新建目录
- **WebDAV 服务**：可挂载为网络驱动器（Windows 资源管理器 / macOS Finder / 手机文件管理器）
- 路径穿越防护、目录白名单（只暴露 `config.yaml` 里 `locations` 指定的目录）

### 多端

- **Web**：由 manager 直接托管，访问 `http://<IP>:16000` 即用，无需单独部署前端
- **Android App**：Expo 构建的 APK，与 Web 共用一套代码
- 小屏自适应：手机端顶部显示服务器切换卡片（仅概览/文件页）

### 认证与安全

- **管理员**：JWT 登录，首次访问引导创建账号；密码 scrypt 加盐哈希
- **Agent**：三重校验 —— 令牌（token）+ RSA 签名验签 + 机器指纹绑定
  - agent 首次启动用 token 请求 handshake，manager 用私钥签名返回，agent 用配置的公钥验签
  - 验签通过后用公钥加密机器指纹注册，manager 解密并记录；指纹变化（换机器/克隆）会被拒绝
- 敏感配置（agent 的 WebDAV 凭据等）用 AES-256 加密存储

---

## 架构

```
┌──────────────┐   ① 每 3s 上送（token + RSA 签名 + 加密快照）
│  rsm-agent   │ ────────────────────────────────────────┐
│  被监控机器   │                                          ▼
│  端口 16700  │                              ┌─────────────────────┐
└──────────────┘                              │    rsm-manager      │
       ▲                                      │    端口 16000        │
       │ ② 反向代理 /agent/*                   │                     │
       │    （文件浏览/预览/下载走这里）        │  · 内存缓存 (10s TTL)│
       │                                      │  · SQLite 落库       │
       └──────────────────────────────────────│  · 历史聚合/清理     │
                                              │  · 托管 Web 静态资源 │
                                              └─────────────────────┘
                                                         ▲
                                    ③ 查询缓存 / API      │
                                              ┌──────────┴──────────┐
                                              │  Web (浏览器)        │
                                              │  Android App         │
                                              └─────────────────────┘
```

**关键设计**：**agent 主动上送，manager 不轮询 agent**。

- 好处：agent 在 NAT/防火墙后也能工作；manager 重启不影响 agent 采集
- 代价：manager 缓存有 10 秒 TTL，超过即标记 `stale`（前端显示"数据已过期"）
- 前端读实时数据**只查 manager 缓存**，不直连 agent；文件操作则通过 manager 的 `/agent/*` 反向代理转发

---

## 开发环境需求

| 依赖 | 版本 | 用途 |
|---|---|---|
| **Node.js** | ≥ 22（实测 22.23.4） | 全部服务与构建脚本 |
| **pnpm** | ≥ 11（`^11.21.0`） | monorepo 包管理，`devEngines` 会强制校验 |
| **JDK** | 17 或 21 | 仅构建 Android APK 需要 |
| **Android SDK** | API 34+，含 NDK 27 + CMake 3.31 | 仅构建 APK 需要 |
| **Docker** | 20+ | 仅部署时需要（开发不需要） |

> Windows 上还需要 `tar`（Win10+ 自带 bsdtar）用于解压 Node 发行包。

安装依赖：

```bash
git clone <repo> && cd remote-resource-manager
pnpm install
```

`postinstall` 会自动执行 `scripts/patch-pdfjs.mjs`（给 pdfjs 打补丁，见[踩坑清单](#开发注意事项踩坑清单)第 9 条），**不要跳过**。

Web 端 PDF/Office/压缩包在线预览依赖 `apps/rsm-app/public/file-viewer/` 下的 Worker/WASM 资源（约 186MB）。该目录由 `file-viewer-copy-assets` CLI 从依赖包复制生成，**已加入 `.gitignore` 不入库**，首次拉取代码后需要生成一次：

```bash
pnpm copy:file-viewer
```

生成后无需重复执行；升级 `@file-viewer/*` 相关依赖版本后再执行一次即可。

---

## 如何启动

### 三个终端

```bash
# 终端 1：manager（端口 16000）
pnpm dev:manager

# 终端 2：agent（端口 16700）
pnpm dev:agent

# 终端 3：前端 Web（端口 8081）
pnpm dev:app-web
```

预期输出：

```
# manager
RSM Manager running on http://0.0.0.0:16000
RSM Manager started successfully.

# agent
RSM Agent running on http://0.0.0.0:16700
Agent started successfully.

# web
Waiting on http://localhost:8081
```

浏览器打开 `http://localhost:8081`。

### 开发命令速查

```bash
# 启动
pnpm dev:manager              # 只启 manager
pnpm dev:agent                # 只启 agent
pnpm dev:all                  # 同时启 agent + manager（turbo）
pnpm dev:app-web              # 前端 Web（8081）
pnpm dev:app-android          # 前端 Android（需连真机/模拟器）

# 生成 Web 端文件预览静态资源（首次 clone / 升级 @file-viewer 后执行）
pnpm copy:file-viewer

# 类型检查（改完代码先跑这个）
cd apps/rsm-manager && npx tsc --noEmit
cd apps/rsm-agent   && npx tsc --noEmit
cd apps/rsm-app     && npx tsc --noEmit

# 构建（不含打包产物）
pnpm build:manager
pnpm build:agent

# Android 真机调试（USB 或无线调试）
adb devices                          # 确认设备在线
adb reverse tcp:8081 tcp:8081        # 让设备能访问本机 Metro
pnpm dev:app-android
```

> **类型检查不等于页面正常**。这个项目多次出现「tsc 通过但布局错乱」（SVG 边距失效、图例撑爆、量纲混用），
> UI 改动务必在浏览器/真机上实际看一眼。

### 首次使用：把 agent 接入 manager

这是**最容易卡住的一步**，必须按顺序做：

**1）在 manager 里创建管理员**

打开 Web → 首次访问会引导设置用户名密码（密码至少 6 位）。

**2）在 manager 里生成 agent 凭据**

「设置 → 客户端 → 添加」，填写名称/IP/端口后保存。保存时会生成并展示：

- `token`：UUID v4 令牌
- `publicKey`：RSA 公钥（PEM 多行文本）

**3）把凭据填进 agent 的 `apps/rsm-agent/config.yaml`**

```yaml
app:
  port: 16700
  webDAV:
    username: agent
    password: agent
  token: '<粘贴 token>'
  publicKey: |
    -----BEGIN PUBLIC KEY-----
    <粘贴 publicKey 的完整内容，保持缩进>
    -----END PUBLIC KEY-----
  locations:
    - path: '~/Downloads'
      alias: Downloads
      readonly: false
      enableCache: false

manager:
  host: '127.0.0.1'      # manager 的地址，跨机填 IP
  port: 16000
  useHttps: false
  reportIntervalSec: 3
  registrationRetryIntervalSec: 10

docker:
  enabled: false
  connectionType: socket
  endpoint: /var/run/docker.sock
```

**4）重启 agent，确认注册成功**

agent 日志应出现 handshake / register 成功；manager 的客户端列表里该 agent 变为在线。

> ⚠️ `publicKey` 是**多行 YAML 块**，粘贴时缩进必须一致，否则解析失败。
> 如果 agent 一直注册不上，先看 agent 日志里的 handshake 报错。

### 验证是否跑通

```bash
# 1. manager 活着
curl http://localhost:16000/api/auth/status
# 期望：{"code":1000,"data":{"needsSetup":false},"msg":""}

# 2. agent 采集正常（直连 agent）
curl http://localhost:16700/api/getOsGeneralInfo
# 期望：{"code":1000,"data":{"platform":"Linux",...}}

# 3. 前端能拿到实时数据（需要管理员 token）
curl "http://localhost:16000/api/manager/getLatestSnapshot?agentId=1" \
  -H "Authorization: Bearer <token>"
# 期望：stale 为 false，snapshot 里有 cpu/mem/disk/network
```

---

## 如何打包部署

### 打包命令

```bash
pnpm package:manager   # manager：后端 + Web + 三平台二进制
pnpm package:agent     # agent：三平台二进制
pnpm package:app       # Android APK
pnpm package:all       # 全部

# 强制重置配置模板（默认保留你改过的 config.yaml / docker-compose.yaml）
pnpm package:manager -- --force
```

产物统一输出到 `out/`。

> `public/file-viewer/`（约 186MB 的预览 Worker/WASM 资源）不入库；`package:manager` 打包 Web 前会自动检查，
> 缺失时自动执行 `file-viewer-copy-assets` 补齐，并在产物中校验 `web/file-viewer/` 是否存在，无需手动处理。

### 产物结构

```
out/
├── manager/
│   ├── binary/    单文件可执行（内置 Node，无需装环境）
│   │   ├── rsm-manager-win-x64.exe      92 MB
│   │   ├── rsm-manager-linux-amd64     128 MB
│   │   ├── rsm-manager-linux-arm64     126 MB
│   │   ├── web/  config.yaml  docker-compose.yaml  README.md
│   └── unpack/    dist + node_modules 方案（需 Node 或 Docker）
│       ├── dist/  vendor/  web/  package.json
│       └── config.yaml  docker-compose.yaml  Dockerfile  README.md
├── agent/
│   ├── binary/   （同上，无 web）
│   └── unpack/
└── app/
    └── rsm-app-1.0.0-arm64.apk          87 MB
```

### binary 与 unpack 怎么选

| | `binary/` | `unpack/` |
|---|---|---|
| 运行依赖 | 无（内置 Node 22 运行时） | 需要 Node 22 或 Docker |
| Docker 部署 | **基础镜像 + 挂载，无需 build** | 需要 `docker compose build` |
| 适合场景 | 生产部署、快速交付 | 需要改依赖/调试 |

**推荐 binary**：镜像不用构建，启动快，体积小。

### 部署 manager（binary）

```bash
cd out/manager/binary
docker compose up -d
```

compose 内容要点：

```yaml
services:
  manager:
    image: debian:bookworm-slim        # 直接用基础镜像，不 build
    working_dir: /app
    ports: ["16000:16000"]
    volumes:
      - ./rsm-manager-linux-amd64:/app/rsm-manager   # 二进制（不能加 :ro，chmod 需要写权限）
      - ./web:/app/web:ro
      - ./config.yaml:/app/config.yaml:ro
      - ./data:/app/data                              # SQLite + JWT 密钥
    environment:
      - MANAGER_CONF=/app/config.yaml
    command: ["sh", "-c", "chmod +x /app/rsm-manager && exec /app/rsm-manager"]
```

打开 `http://<服务器IP>:16000`。

> **ARM 服务器**：把挂载的 `rsm-manager-linux-amd64` 改成 `rsm-manager-linux-arm64`。

### 部署 agent（binary）

```bash
cd out/agent/binary
# 先改 config.yaml 的 manager.host / token / publicKey
# 再改 docker-compose.yaml 里 ./files 的宿主机路径
docker compose up -d
```

### 不装 Docker，直接跑二进制

```bash
# Linux
chmod +x rsm-manager-linux-amd64
MANAGER_CONF=./config.yaml ./rsm-manager-linux-amd64

# Windows
set MANAGER_CONF=./config.yaml
rsm-manager-win-x64.exe
```

**必须设置 `MANAGER_CONF` / `AGENT_CONF`**：二进制内没有默认配置路径。

### 安装 APK

```bash
adb install out/app/rsm-app-1.0.0-arm64.apk
```

App 登录页的「Manager 地址」填 `http://<服务器IP>:16000`（**不能填 localhost**，那指向手机自己）。

### 增量打包行为

| 类型 | 重新打包时 |
|---|---|
| dist / web / binary / vendor / package.json / APK | **覆盖** |
| `config.yaml`、`docker-compose.yaml` | **保留**（`--force` 可强制重置） |
| 旧版 compose（含 `build:` 或自定义镜像名） | 自动升级为新版 |
| binary 目录残留的 Dockerfile | 自动删除 |
| 旧顶层布局的配置 | 迁移到 `unpack/` 后清理，`data/` 保留 |

---

## 开发注意事项（踩坑清单）

> 以下全部是实际踩过的坑，按「症状 → 原因 → 对策」组织。改代码前扫一遍能省几轮返工。

### 后端

**1. NestJS 在 ESM + tsx 下构造注入会静默失败**

- 症状：service 里的依赖是 `undefined`，不报错，调用时才炸
- 原因：`emitDecoratorMetadata` 在 ESM 下生成的元数据不可靠
- 对策：**新增 service 依赖时显式写 `@Inject(XxxService)`**，不要依赖类型推断

**2. `better-sqlite3` 不支持单条 SQL 含多条语句**

- 症状：`OrmModule` 建表时报语法错误
- 对策：建表 / 建索引拆成数组逐条执行（见 `OrmModule.ts` 的 `postSql`）

**3. `InjectUser` 在用户表为空时返回 null**

- 症状：`find({where: {userId: null}})` 抛 TypeORM 错误
- 原因：`req.curUser` 查不到用户
- 对策：`OrmModule.ensureDefaultUser()` 兜底插入初始管理员；改登录逻辑时一并调整

**4. 静态资源被 JWT 中间件拦掉**

- 症状：访问根路径返回 401，登录页都加载不出来
- 原因：中间件对所有非公开路径要求鉴权
- 对策：`isBackendPath()` 只对 `/api/*`、`/agent/*` 鉴权，其余（静态资源、SPA 路由）放行

**5. `/agent` 代理只认 header 里的 agentId**

- 症状：图片预览、系统应用打开文件时返回 `No agent id specified`
- 原因：`<Image>`、系统下载器无法附加自定义 header
- 对策：`extractAgentId` 支持从 query 参数 `agentId` 回退读取；下载 URL 用 `RestHub.getFileDownloadUrl()` 生成（自带 token + agentId）

**6. Windows 上 `systeminformation` 数据缺失**

| 症状 | 原因 | 对策 |
|---|---|---|
| 磁盘列表为空 | `si.fsSize()` 在 Windows 返回 `[]` | 回退用 `staticInfo.disk.block` |
| 网络曲线全丢 | 网卡 `operstate` 常为 `unknown` | 过滤条件用 `=== 'down'`，不要用 `!== 'up'` |
| 磁盘 IO 恒为 0 | `si.disksIO()` 在 Windows 不可用 | 已知限制，Linux 正常 |

### 前端（React Native / Expo）

**7. 不要用 heroui-native 的 `Button`**

- 症状：控制台刷 `[colorKit.RGB] An error occurred while attempting to convert...`
- 原因：`outline`/`ghost` 变体内部调 `colorKit.setAlpha()`，而 web 端 `useCSSVariable` 返回的是未解析的 `color-mix(...)` 字符串
- 对策：用自绘的 `components/AppButton.tsx`；同理 `useThemeColor` 只能用于 style/SVG fill，不能喂给 colorKit

**8. SVG 图表的 `viewBox` 宽度不能写死**

- 症状：改 `padding` 完全没效果
- 原因：`viewBox="0 0 600 220"` 与实际渲染宽度不同，SVG 等比缩放把内边距一起缩放了
- 对策：`onLayout` 量真实宽度，`viewBox` 用真实宽度（1:1 映射）

**9. pdfjs 的动态 import 会阻塞 Web 生产打包**

- 症状：`expo export` 报 `SyntaxError: Invalid call at line 29: import(this.workerSrc)`
- 原因：`@file-viewer/renderer-pdf` 内置的 pdfjs 用了变量参数的 `import()`
- 对策：`scripts/patch-pdfjs.mjs` 改成 `new Function("u","return import(u)")`，挂在 `postinstall`（幂等，可重复执行）

**10. Android 上嵌套 ScrollView 不滚动**

- 症状：卡片内出现滚动条但滑不动，手势带动整页
- 原因：Android 的嵌套滚动默认不把手势给内层；**双层竖向 ScrollView 嵌套**会加剧
- 对策：内层加 `nestedScrollEnabled`；**不要在外层再套一个竖向 ScrollView**（`index.tsx` 已改为 `View`）

**11. 绝对定位的弹层被祖先 `overflow: hidden` 裁掉**

- 症状：点击下拉"没反应"，实际是弹层渲染了但看不见也点不到
- 原因：父容器为圆角设了 `overflow: 'hidden'`，把溢出部分裁掉
- 对策：容器不要设 `overflow: 'hidden'`，圆角由内部元素自己带；排查时用 `document.elementFromPoint()` + 遍历祖先的 `getComputedStyle(p).overflow`

**12. 移动端不要用 `onStartShouldSetResponder` 做图表交互**

- 症状：图表区域无法滚动页面
- 对策：用 `Pressable` 覆盖层做点击定位（不影响滚动），Web 端用 `onMouseMove`

**13. RN 的 `View` 类型没有 `onMouseMove`**

- 原因：RNW 运行时支持，但类型定义里没有
- 对策：`{...({onMouseMove: fn} as any)}` 绕过 TS

**14. 图标渐变 id 不能用中文名**

- 症状：多个系列颜色串了
- 原因：`replace(/\W/g,'')` 把中文清空导致 id 冲突
- 对策：用索引生成 id（`grad-0`、`grad-1`）

### 构建与打包

**15. `nest build` 在受限环境会因删 dist 失败而返回非 0**

- 症状：`[safe-delete] 操作失败`，但 dist 实际已生成
- 对策：打包脚本改用 `npx tsc -p tsconfig.json` 直编

**16. 共享包的 `main` 指向 `.ts` 源码**

- 症状：产物 `node dist/main.js` 报 `Cannot find module` 或语法错误
- 原因：`packages/rsm-shared-*` 的 `main` 是 `./src/index.ts`（开发期 tsx 直跑）
- 对策：产物 `vendor/` 里必须改写为 `./dist/index.js`

**17. composite 项目的 tsbuildinfo 让 tsc 跳过输出**

- 症状：删了 dist 重新编译，产物是空的
- 对策：删 dist 时同时删 `tsconfig.tsbuildinfo`

**18. `expo export` 输出到产物目录会触发 npm install**

- 症状：`out/manager/` 里混入 `node_modules` 和 `package-lock.json`
- 原因：expo 检测到同级 `package.json`，把它当成项目根
- 对策：先输出到 `.tmp-package-web` 再复制进产物

**19. gradle release 并发编译冲突**

- 症状：`Process 'command cmd' finished with non-zero exit value 5`（访问被拒）
- 原因：4 个 ABI × `org.gradle.parallel=true` × 2GB 堆，`prefab_command.bat` 抢文件锁
- 对策：`--max-workers=1 -PreactNativeArchitectures=arm64-v8a`，且 **`createBundleReleaseJsAndAssets` 必须单独先跑**

**20. APK 体积 301MB**

- 原因：`libreactnative.so` 134MB 未 strip（`RelWithDebInfo` 构建类型）
- 对策：`-Pexpo.useLegacyPackaging=true` 压缩 .so → 87MB

**21. Windows 的 bsdtar 把盘符当远程主机**

- 症状：`tar (child): Cannot connect to D: resolve failed`
- 对策：`tar -xzf` 用相对路径 + `cwd`，不要传绝对路径

### SEA 二进制（打包脚本相关）

**22. `import.meta.url` 在 CJS 输出为空**

- 症状：`createRequire(undefined)` 抛 `ERR_INVALID_ARG_VALUE`
- 对策：banner 注入 `var __metaUrl = require('url').pathToFileURL(__filename).href` + `--define:import.meta.url=__metaUrl`

**23. SEA 的 `require()` 只允许内置模块**

- 症状：`No such built-in module: better-sqlite3`
- 关键：`require` 在模块创建时已绑定函数引用，**patch `Module._load` / `Module.prototype.require` 全部无效**
- 对策：banner 里用 `createRequire` 从真实路径加载驱动，挂到 `globalThis.__RSM_SQLITE_DRIVER__`，`OrmModule` 读它作为 `TypeOrmModule.forRoot({driver})` 传入（TypeORM 官方扩展点）

**24. 原生模块必须释放到磁盘**

- 原因：SEA 虚拟文件系统不能 dlopen
- 对策：assets 用 `bs/` 前缀打包 better-sqlite3 的 `lib/*.js` + 单平台 `.node`，启动时释放到 `os.tmpdir()/rsm-sea-native`

**25. 二进制挂载不能加 `:ro`**

- 症状：`chmod: Read-only file system`
- 对策：compose 里二进制那条挂载不加 `:ro`；`web`、`config` 可以加

**26. `command` 里必须加 `exec`**

- 症状：`docker stop` 要等 10 秒才停，SQLite 可能来不及落盘
- 原因：`sh` 占着 PID 1，SIGTERM 传不到二进制
- 对策：`chmod +x /app/rsm-manager && exec /app/rsm-manager`

### 运行与运维

**27. SQLite 是单文件，必须备份**

```bash
# 每天 3 点备份，保留 7 天
0 3 * * * cp /opt/rsm/manager/data/rsm.db /backup/rsm-$(date +\%F).db && find /backup -name 'rsm-*.db' -mtime +7 -delete
```

**28. `data/` 目录包含 JWT 密钥**

`data/.jwt-secret` 丢失会导致所有已登录用户失效；`data/rsm.db` 丢失会丢全部历史数据与账号。

**29. 时间统一用毫秒时间戳**

数据库里存 UTC 毫秒时间戳，展示层做本地化，**不要存本地时间字符串**。

---

## 目录结构

```
remote-resource-manager/
├── apps/
│   ├── rsm-agent/              被监控机器上的采集端（NestJS，端口 16700）
│   │   ├── src/service/        SystemInfoService / DockerService / FileService / ReporterService / AuthService
│   │   ├── src/controller/     ResourceController（采集 API）/ FileController（文件 API）
│   │   └── config.yaml         token / publicKey / locations / manager 地址
│   ├── rsm-manager/            中央管理端（NestJS，端口 16000）
│   │   ├── src/service/        MonitorService（缓存+落库）/ GatewayService（反向代理）/ AuthService / CryptoService
│   │   ├── src/controller/     Auth / Manager / AgentReport / AgentAuth
│   │   ├── src/module/OrmModule.ts   手写建表 SQL + 幂等迁移
│   │   └── config.yaml         端口 / dataDir / aesKey / webDir / 保留策略
│   └── rsm-app/                前端（Expo Router，Web + Android 一套代码）
│       ├── src/app/(tabs)/     index（概览）/ explore（文件）/ setting（设置）
│       ├── src/components/     LineChart / MonitorPanel / AppButton / AgentSelector / FilePreview
│       ├── src/rest/           RestHub（全部 API 调用集中在此）
│       └── android/            原生工程（prebuild 生成）
├── packages/
│   ├── rsm-shared-all/         三端共享类型 + 统一响应体 R
│   └── rsm-shared-backend/     Nest 装饰器（InjectUser）/ 中间件 / 配置读取
├── scripts/
│   ├── package.mjs             打包入口（manager / agent / app / all）
│   ├── patch-pdfjs.mjs         pdfjs 补丁（postinstall 自动执行）
│   └── sea/                    SEA 二进制构建（sea-build.mjs / banner.cjs）
├── out/                        打包产物（git 忽略）
└── .cache/node-bin/            各平台 Node 二进制缓存（约 300MB，加速打包）
```

---

## 接口速查

统一响应体：`{code: 1000, data: ..., msg: ""}`，`code === 1000` 为成功。

### manager（前端调用）

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/auth/status` | 是否需要初始化管理员（免登录） |
| POST | `/api/auth/setup` | 首次创建管理员（免登录） |
| POST | `/api/auth/login` | 登录，返回 JWT（免登录） |
| GET | `/api/auth/me` | 当前用户 |
| POST | `/api/auth/changePassword` | 修改密码 |
| GET | `/api/manager/getSettings` | 全局设置 |
| POST | `/api/manager/updateSettings` | 更新设置 |
| GET | `/api/manager/getAgents` | agent 列表 |
| POST | `/api/manager/generateAgentCredentials` | 生成 token + RSA 密钥对 |
| POST | `/api/manager/addAgent` | 添加 agent |
| POST | `/api/manager/updateAgent` | 更新 agent |
| POST | `/api/manager/deleteAgent` | 删除 agent |
| POST | `/api/manager/clearAgentFingerprint` | 清除机器指纹（换机时用） |
| POST | `/api/manager/kickAgent` | 踢下线 |
| GET | `/api/manager/queryHistory` | 历史数据（`metric=cpu/mem/disk/net/docker`） |
| GET | `/api/manager/getLatestSnapshot` | **实时数据唯一来源**（返回 `stale` 标记） |
| ALL | `/agent/*` | 反向代理到 agent，需 header `rsm-agent-id` 或 query `agentId` |

### agent（经 manager 代理，前缀 `/agent`）

采集：`/api/getHardwareGeneralInfo`、`getOsGeneralInfo`、`getCpuGeneralInfo`、`getCpuDynamicInfo`、`getCpuUsageInfo`、`getMemGeneralInfo`、`getMemDynamicInfo`、`getMemUsageInfo`、`getGpuDynamicInfo`、`getDiskGeneralInfo`、`getDiskDynamicInfo`、`getDiskUsageInfo`、`getNetworkGeneralInfo`、`getNetworkDynamicInfo`、`getNetworkUsageInfo`、`getDockerServiceInfo`、`getContainers`、`collectSnapshot`

文件：`GET /api/file/list?path=`、`GET /api/file/read?path=`、`POST /api/file/operate`（`{op: delete|move|copy|mkdir, source, target?}`）、`GET /api/file/download?path=`、`POST /api/file/upload`

WebDAV：`/webdav`（HTTP Basic 鉴权，账号见 `config.yaml` 的 `app.webDAV`）

### agent → manager（上报）

`POST /api/agent/auth/handshake`、`POST /api/agent/auth/register`、`POST /api/agent/report`

---

## 常见问题

**Q：前端一直显示"暂无数据"**

按顺序排查：

1. agent 是否在跑？`curl http://<agentIP>:16700/api/getOsGeneralInfo`
2. agent 日志里 handshake / register 是否成功？（token 或 publicKey 错会失败）
3. manager 里该 agent 是否在线？（被踢下线或指纹不匹配会离线）
4. `getLatestSnapshot` 返回的 `stale` 是否为 `true`？（agent 没在上送）

**Q：agent 注册失败，日志报验签不通过**

`config.yaml` 里的 `publicKey` 与 manager 侧保存的私钥不配对。重新在 manager 里生成凭据，把新的 token + publicKey 一起替换。

**Q：换了一台机器，agent 提示指纹不匹配**

设计如此（防止 token 泄露后被克隆）。在 manager 里对该 agent 执行「清除指纹」，agent 重启后会重新绑定。

**Q：改了 `config.yaml` 不生效**

- 容器部署：`docker compose restart`（配置是挂载进去的只读文件，改宿主机文件即可）
- 直接跑二进制：重启进程
- 注意 `MANAGER_CONF` / `AGENT_CONF` 指向的路径是否就是你在改的那个文件

**Q：Web 端上传大文件失败**

`main.ts` 里 bodyParser 限制 10GB，nginx 反代默认只有 1MB，需要调 `client_max_body_size`。

**Q：手机 App 连不上 manager**

- Manager 地址不能填 `localhost`
- 云服务器需放行 16000 端口
- App 是 debug 签名，安装时需允许「未知来源」

**Q：打包时提示 `expo export` 失败**

已内置 2 次重试。若仍失败，手动执行 `cd apps/rsm-app && npx expo export --platform web --output-dir <dir>` 看详细报错；常见原因是 `postinstall` 的 pdfjs 补丁没生效（跑一次 `node scripts/patch-pdfjs.mjs`）。

**Q：打包后 manager 根路径 404**

`config.yaml` 的 `webDir` 指向的目录里没有 `index.html`。binary 版确认 `web/` 与二进制同级；unpack 版确认 `web/` 已生成。

---

## 已知限制

- APK 为 **debug 签名**、仅含 **arm64-v8a**，适合内部分发；对外发布需自备 keystore 并配置 release 签名
- 二进制为**交叉构建**：Windows 版已实测运行，Linux 两版基于同一流程产出（ELF 结构完整），**建议在目标平台实测一次**
- 当前为**单管理员**模型，未做多用户与权限分级
- SQLite 单机存储，不支持多 manager 实例共享数据
- Windows 上磁盘 IO 速率不可用（`systeminformation` 限制）
