# RSM 远程资源管理器

> Build with AI.

简体中文 | [English](./README.en.md)

一套自托管的服务器监控与文件管理系统。在目标机器装一个轻量 agent，就能在浏览器或手机 App 上查看 CPU/内存/磁盘/网络/Docker 的实时曲线与历史数据，并直接浏览、预览、上传、下载该机器上的文件。

---

## 目录

- [功能说明](#功能说明)
- [架构](#架构)
- [开发环境需求](#开发环境需求)
- [如何启动](#如何启动)
- [如何打包部署](#如何打包部署)
- [目录结构](#目录结构)

---

## 功能说明

### 资源监控

| 模块       | 采集内容                                                                           |
|------------|------------------------------------------------------------------------------------|
| **CPU**    | 总使用率、每核心使用率、用户/系统/空闲/Nice/中断 分解、频率、温度、物理/逻辑核心数 |
| **内存**   | 总容量、已用、活跃、缓存、可用、Swap；每条内存条的厂商/类型/频率                   |
| **磁盘**   | 各挂载点使用率、读写速率；块设备型号/容量/文件系统                                 |
| **网络**   | 各网卡收发速率与累计流量                                                           |
| **Docker** | 服务概览、容器列表与资源占用（可选，需挂载 socket）                                |
| **系统**   | 发行版、内核、架构、主机名、主板、BIOS、序列号、虚拟化                             |

- 实时数据：agent 每 2 秒上送一次，前端 2 秒轮询
- 历史数据：秒级保留 1 天、分钟级 7 天、3 分钟级 30 天

### 文件管理

- 目录浏览、面包屑导航
- 在线预览：图片、文本、PDF、Office、压缩包（Web 端基于 file-viewer）
- 移动端：图片/文本内嵌预览，其余调用系统应用打开；单独的「分享」入口
- 上传、下载、重命名、删除、新建目录
- 路径穿越防护、目录白名单（只暴露 `config.yaml` 里 `locations` 指定的目录）

### 多端

- **Web**：由 manager 直接托管，访问 `http://<IP>:16000` 即用，无需单独部署前端
- **Android App**：Expo 构建的 APK，与 Web 共用一套代码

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

---

## 开发环境需求

| 依赖 | 版本 | 用途 |
|---|---|---|
| **Node.js** | ≥ 22（实测 22.23.4） | 全部服务与构建脚本 |
| **pnpm** | ≥ 11（`^11.21.0`） | monorepo 包管理，`devEngines` 会强制校验 |
| **JDK** | 17 或 21 | 仅构建 Android APK 需要 |
| **Android SDK** | API 34+，含 NDK 27 + CMake 3.31 | 仅构建 APK 需要 |
| **Docker** | 20+ | 仅部署时需要（开发不需要） |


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


### 首次使用：把 agent 接入 manager

**1）在 manager 里创建管理员**

打开 Web → 首次访问会引导设置用户名密码（密码至少 6 位）。

**2）在 manager 里生成 agent 凭据**

「设置 → 客户端 → 添加」，填写Agent信息后保存。会生成并展示：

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
  enabled: true
  connectionType: socket
  endpoint: /var/run/docker.sock
```

**4）重启 agent，确认注册成功**

agent 日志应出现 handshake / register 成功；manager 的客户端列表里该 agent 变为在线。

> ⚠️ `publicKey` 是**多行 YAML 块**，粘贴时缩进必须一致，否则解析失败。
> 如果 agent 一直注册不上，先看 agent 日志里的 handshake 报错。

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

### 产物结构

```
out/
├── manager/
│   ├── binary/    二进制可执行文件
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

`docker-compose示例`

```yaml
# 镜像只装 smartmontools 这一个依赖；二进制 / 配置 / 暴露目录 全部通过 volumes 挂载
# ⚠️ 启动前请先改 config.yaml 的 manager.host / token / publicKey，并将config.yaml正确挂载，以及下方 ./files 路径
services:
  agent:
    build:
      context: .
      dockerfile: Dockerfile
    image: rsm-agent-binary:1.0.0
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
    # Docker 默认设备 cgroup 会拒绝打开块设备。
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
      # ⚠️ 宿主机目录 → 容器内 /data/files（暴漏为webdav的目录，需将config.yaml中配置的apps.locations正确映射挂载）
      - ./files:/data/files
      # 宿主机真实块设备：smartctl 读 SMART / 型号 / 容量必须能看到设备节点
      - /dev:/dev
      # /sys/block 提供磁盘型号与分区拓扑（systeminformation 的 diskLayout / blockDevices 依赖）
      - /sys:/sys:ro
      # 需要监控本机 Docker 时，取消下面一行注释，并把 config.yaml 的 docker.enabled 改为 true
      # - /var/run/docker.sock:/var/run/docker.sock:ro
    environment:
      - TZ=Asia/Shanghai
      - NODE_ENV=production
      # 配置文件路径（程序按此环境变量定位配置）
      - AGENT_CONF=/app/config.yaml
    command: ["sh", "-c", "chmod +x /app/rsm-agent && exec /app/rsm-agent"]
```

`Dockerfile示例`：

```yaml
# 只提供 smartmontools 依赖；agent 二进制、配置、暴露目录均由 docker-compose 挂载
FROM debian:bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update \
 && apt-get install -y --no-install-recommends smartmontools \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
```

### 不装 Docker，直接跑二进制

```bash
# Linux
chmod +x rsm-manager-linux-amd64
MANAGER_CONF=./config.yaml
./rsm-manager-linux-amd64

# Windows
set MANAGER_CONF=./config.yaml
rsm-manager-win-x64.exe
```

**必须设置 `MANAGER_CONF` / `AGENT_CONF`** 指定配置文件路径。

### 安装 APK

```bash
adb install out/app/rsm-app-1.0.0-arm64.apk
```

App 登录页的「Manager 地址」填 `http://<服务器IP>:16000`，可使用https或者域名（**不能填 localhost**，那指向手机自己）。

### 增量打包行为

| 类型 | 重新打包时 |
|---|---|
| dist / web / binary / vendor / package.json / APK | **覆盖** |
| `config.yaml`、`docker-compose.yaml` | **保留**（`--force` 可强制重置） |
| 旧版 compose（含 `build:` 或自定义镜像名） | 自动升级为新版 |
| binary 目录残留的 Dockerfile | 自动删除 |
| 旧顶层布局的配置 | 迁移到 `unpack/` 后清理，`data/` 保留 |

---

### 运行与运维

 SQLite 是单文件，可通过Cron备份

```bash
# 每天 3 点备份，保留 7 天
0 3 * * * cp /opt/rsm/manager/data/rsm.db /backup/rsm-$(date +\%F).db && find /backup -name 'rsm-*.db' -mtime +7 -delete
```

---

## 目录结构

```
remote-resource-manager/
├── apps/
│   ├── rsm-agent/              被监控机器上的采集端（NestJS，端口 16700）
│   │   ├── src/service/        SystemInfoService / DockerService / ReporterService / AuthService
│   │   ├── src/controller/     ResourceController（采集 / 容器操作 / 静态信息刷新 API）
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

## 截图

![核心](./img/核心.png)
![Docker](./img/docker.png)
![文件](./img/文件.png)
![设置](./img/设置.png)