# RSM — Remote Resource Manager

> Build with AI.

[简体中文](./README.md) | English

A self-hosted server monitoring and file management system. Install a lightweight agent on a target machine, then view real-time charts and historical data for CPU / memory / disk / network / Docker from a browser or the mobile app — and browse, preview, upload and download files on that machine directly.

---

## Table of Contents

- [Features](#features)
- [Architecture](#architecture)
- [Development Requirements](#development-requirements)
- [How to Run](#how-to-run)
- [How to Package and Deploy](#how-to-package-and-deploy)
- [Project Structure](#project-structure)

---

## Features

### Resource Monitoring

| Module       | Collected data                                                                                                     |
|--------------|--------------------------------------------------------------------------------------------------------------------|
| **CPU**      | Total usage, per-core usage, user/system/idle/nice/interrupt breakdown, frequency, temperature, physical/logical core count |
| **Memory**   | Total, used, active, cached, available, swap; vendor/type/frequency of each memory module                          |
| **Disk**     | Usage and read/write throughput per mount point; block device model / capacity / filesystem                       |
| **Network**  | Per-interface send/receive rate and cumulative traffic                                                             |
| **Docker**   | Service overview, container list and resource usage (optional, requires mounting the socket)                       |
| **System**   | Distro, kernel, architecture, hostname, motherboard, BIOS, serial number, virtualization                            |

- Real-time data: the agent reports every 2 seconds, the frontend polls every 2 seconds
- Historical data: second-level retained for 1 day, minute-level for 7 days, 3-minute-level for 30 days

### File Management

- Directory browsing with breadcrumb navigation
- Online preview: images, text, PDF, Office documents, archives (Web uses file-viewer)
- Mobile: images/text are previewed inline, everything else is opened with a system app; a dedicated "Share" entry is provided
- Upload, download, rename, delete, create directory
- Path traversal protection and a directory allowlist (only directories listed in `locations` of `config.yaml` are exposed)

### Multi-platform

- **Web**: hosted directly by the manager — just open `http://<IP>:16000`, no separate frontend deployment
- **Android App**: an Expo-built APK sharing the same codebase as the Web version

---

## Architecture

```
┌──────────────┐   ① reports every 3s (token + RSA signature + encrypted snapshot)
│  rsm-agent   │ ────────────────────────────────────────┐
│ monitored    │                                          ▼
│  machine     │                              ┌─────────────────────┐
│  port 16700  │                              │    rsm-manager      │
└──────────────┘                              │    port 16000       │
       ▲                                      │                     │
       │ ② reverse proxy /agent/*             │  · in-memory cache  │
       │    (file browse/preview/download)    │    (10s TTL)        │
       │                                      │  · SQLite storage   │
       └──────────────────────────────────────│  · history rollup   │
                                              │    / cleanup        │
                                              │  · hosts Web assets │
                                              └─────────────────────┘
                                                         ▲
                                    ③ query cache / API    │
                                              ┌──────────┴──────────┐
                                              │  Web (browser)      │
                                              │  Android App        │
                                              └─────────────────────┘
```

---

## Development Requirements

| Dependency    | Version                                        | Purpose                                              |
|---------------|------------------------------------------------|------------------------------------------------------|
| **Node.js**   | ≥ 22 (tested with 22.23.4)                     | All services and build scripts                       |
| **pnpm**      | ≥ 11 (`^11.21.0`)                              | Monorepo package manager; enforced via `devEngines`  |
| **JDK**       | 17 or 21                                       | Only needed to build the Android APK                 |
| **Android SDK** | API 34+, with NDK 27 + CMake 3.31            | Only needed to build the APK                         |
| **Docker**    | 20+                                            | Only needed for deployment (not for development)     |

Install dependencies:

```bash
git clone <repo> && cd remote-resource-manager
pnpm install
```

`postinstall` automatically runs `scripts/patch-pdfjs.mjs` (patches pdfjs — see item 9 of the development pitfalls list). **Do not skip it.**

Online preview of PDF / Office / archives on the Web relies on the Worker/WASM assets under `apps/rsm-app/public/file-viewer/` (about 186 MB). That directory is generated from the dependency packages by the `file-viewer-copy-assets` CLI and is **git-ignored**, so it must be generated once after the first clone:

```bash
pnpm copy:file-viewer
```

No need to run it again afterwards; only re-run it after upgrading the `@file-viewer/*` dependencies.

---

## How to Run

### Three terminals

```bash
# Terminal 1: manager (port 16000)
pnpm dev:manager

# Terminal 2: agent (port 16700)
pnpm dev:agent

# Terminal 3: frontend Web (port 8081)
pnpm dev:app-web
```

Expected output:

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

Then open `http://localhost:8081` in your browser.

### Command cheat sheet

```bash
# Run
pnpm dev:manager              # manager only
pnpm dev:agent                # agent only
pnpm dev:all                  # agent + manager together (turbo)
pnpm dev:app-web              # frontend Web (8081)
pnpm dev:app-android          # frontend Android (requires a device/emulator)

# Generate Web file-preview static assets (first clone / after upgrading @file-viewer)
pnpm copy:file-viewer

# Type check (run this first after changing code)
cd apps/rsm-manager && npx tsc --noEmit
cd apps/rsm-agent   && npx tsc --noEmit
cd apps/rsm-app     && npx tsc --noEmit

# Build (without packaging artifacts)
pnpm build:manager
pnpm build:agent

# Android on-device debugging (USB or wireless debugging)
adb devices                          # confirm the device is online
adb reverse tcp:8081 tcp:8081        # let the device reach the local Metro server
pnpm dev:app-android
```

### First-time setup: connecting an agent to the manager

**1) Create the administrator in the manager**

Open the Web UI → the first visit guides you through setting a username and password (password of at least 6 characters).

**2) Generate agent credentials in the manager**

Go to "Settings → Clients → Add", fill in the agent information and save. The following will be generated and displayed:

- `token`: a UUID v4 token
- `publicKey`: an RSA public key (multi-line PEM text)

**3) Put the credentials into the agent's `apps/rsm-agent/config.yaml`**

```yaml
app:
  port: 16700
  webDAV:
    username: agent
    password: agent
  token: '<paste token>'
  publicKey: |
    -----BEGIN PUBLIC KEY-----
    <paste the full publicKey content, keep the indentation>
    -----END PUBLIC KEY-----
  locations:
    - path: '~/Downloads'
      alias: Downloads
      readonly: false
      enableCache: false

manager:
  host: '127.0.0.1'      # manager address; use the IP when on another machine
  port: 16000
  useHttps: false
  reportIntervalSec: 3
  registrationRetryIntervalSec: 10

docker:
  enabled: true
  connectionType: socket
  endpoint: /var/run/docker.sock
```

**4) Restart the agent and confirm it registered**

The agent log should show a successful handshake / register; in the manager's client list the agent becomes online.

> ⚠️ `publicKey` is a **multi-line YAML block** — the indentation must be consistent when pasting, otherwise parsing fails.
> If the agent keeps failing to register, check the handshake error in the agent log first.

---

## How to Package and Deploy

### Packaging commands

```bash
pnpm package:manager   # manager: backend + Web + binaries for three platforms
pnpm package:agent     # agent: binaries for three platforms
pnpm package:app       # Android APK
pnpm package:all       # everything

# Force a reset of the config templates (by default your modified config.yaml / docker-compose.yaml are kept)
pnpm package:manager -- --force
```

All artifacts are written to `out/`.

### Artifact layout

```
out/
├── manager/
│   ├── binary/    binary executables
│   │   ├── rsm-manager-win-x64.exe      92 MB
│   │   ├── rsm-manager-linux-amd64     128 MB
│   │   ├── rsm-manager-linux-arm64     126 MB
│   │   ├── web/  config.yaml  docker-compose.yaml  README.md
│   └── unpack/    dist + node_modules approach (requires Node or Docker)
│       ├── dist/  vendor/  web/  package.json
│       └── config.yaml  docker-compose.yaml  Dockerfile  README.md
├── agent/
│   ├── binary/   (same as above, without web)
│   └── unpack/
└── app/
    └── rsm-app-1.0.0-arm64.apk          87 MB
```

### binary vs unpack — which one?

| | `binary/` | `unpack/` |
|---|---|---|
| Runtime dependency | None (Node 22 runtime bundled) | Requires Node 22 or Docker |
| Docker deployment | **Base image + volumes, no build needed** | Requires `docker compose build` |
| Best for | Production deployment, quick delivery | Modifying dependencies / debugging |

**`binary` is recommended**: no image build, fast startup, small footprint.

### Deploying the manager (binary)

```bash
cd out/manager/binary
docker compose up -d
```

Key points of the compose file:

```yaml
services:
  manager:
    image: debian:bookworm-slim        # use the base image directly, no build
    working_dir: /app
    ports: ["16000:16000"]
    volumes:
      - ./rsm-manager-linux-amd64:/app/rsm-manager   # the binary (do not add :ro, chmod needs write access)
      - ./web:/app/web:ro
      - ./config.yaml:/app/config.yaml:ro
      - ./data:/app/data                              # SQLite + JWT secret
    environment:
      - MANAGER_CONF=/app/config.yaml
    command: ["sh", "-c", "chmod +x /app/rsm-manager && exec /app/rsm-manager"]
```

Then open `http://<server-IP>:16000`.

> **ARM servers**: change the mounted `rsm-manager-linux-amd64` to `rsm-manager-linux-arm64`.

### Deploying the agent (binary)

```bash
cd out/agent/binary
# first edit manager.host / token / publicKey in config.yaml
# then edit the host path of ./files in docker-compose.yaml
docker compose up -d
```

`docker-compose example`

```yaml
# The image installs only one dependency, smartmontools; the binary / config / exposed directories
# are all mounted through volumes.
# ⚠️ Before starting, edit manager.host / token / publicKey in config.yaml, mount config.yaml correctly,
#    and set the ./files path below.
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
    # smartctl reads SMART and partition information by accessing host block devices directly
    # through ioctl(SG_IO), which the default container capability set does not allow;
    # the minimum necessary privileges are granted here (safer than privileged)
    cap_add:
      - SYS_RAWIO
      - SYS_ADMIN
    # Docker's default device cgroup denies opening block devices.
    # Allow them by device major number (sd / nvme / dm / vd / md, etc.). If SMART still cannot be
    # read (e.g. behind a RAID controller), temporarily switch to privileged: true to troubleshoot.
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
      # the binary (use rsm-agent-linux-arm64 on arm64 servers)
      - ./rsm-agent-linux-amd64:/app/rsm-agent
      # config
      - ./config.yaml:/app/config.yaml:ro
      # ⚠️ host directory → /data/files inside the container (exposed via WebDAV; the
      #    apps.locations entries in config.yaml must be mapped and mounted correctly)
      - ./files:/data/files
      # host block devices: smartctl must see the device nodes to read SMART / model / capacity
      - /dev:/dev
      # /sys/block provides disk models and partition topology (needed by systeminformation's
      # diskLayout / blockDevices)
      - /sys:/sys:ro
      # to monitor the local Docker, uncomment the line below and set docker.enabled to true in config.yaml
      # - /var/run/docker.sock:/var/run/docker.sock:ro
    environment:
      - TZ=Asia/Shanghai
      - NODE_ENV=production
      # config file path (the program locates its config through this environment variable)
      - AGENT_CONF=/app/config.yaml
    command: ["sh", "-c", "chmod +x /app/rsm-agent && exec /app/rsm-agent"]
```

`Dockerfile example`:

```yaml
# Provides only the smartmontools dependency; the agent binary, config and exposed directories
# are all mounted by docker-compose.
FROM debian:bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update \
 && apt-get install -y --no-install-recommends smartmontools \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
```

### Running the binary without Docker

```bash
# Linux
chmod +x rsm-manager-linux-amd64
MANAGER_CONF=./config.yaml
./rsm-manager-linux-amd64

# Windows
set MANAGER_CONF=./config.yaml
rsm-manager-win-x64.exe
```

**`MANAGER_CONF` / `AGENT_CONF` must be set** to point at the config file.

### Installing the APK

```bash
adb install out/app/rsm-app-1.0.0-arm64.apk
```

On the app's login page, set "Manager address" to `http://<server-IP>:16000`; HTTPS or a domain name also works (**do not use localhost** — that points at the phone itself).

### Incremental packaging behaviour

| Item | On re-packaging |
|---|---|
| dist / web / binary / vendor / package.json / APK | **Overwritten** |
| `config.yaml`, `docker-compose.yaml` | **Kept** (`--force` resets them) |
| Old compose files (with `build:` or a custom image name) | Automatically upgraded to the new version |
| Leftover Dockerfile in the binary directory | Automatically deleted |
| Config in the old top-level layout | Migrated into `unpack/` and then cleaned up; `data/` is kept |

---

### Operations

SQLite is a single file, so it can be backed up with cron:

```bash
# back up at 3 AM daily, keep 7 days
0 3 * * * cp /opt/rsm/manager/data/rsm.db /backup/rsm-$(date +\%F).db && find /backup -name 'rsm-*.db' -mtime +7 -delete
```

---

## Project Structure

```
remote-resource-manager/
├── apps/
│   ├── rsm-agent/              collector running on the monitored machine (NestJS, port 16700)
│   │   ├── src/service/        SystemInfoService / DockerService / ReporterService / AuthService
│   │   ├── src/controller/     ResourceController (collection / container operations / static info refresh API)
│   │   └── config.yaml         token / publicKey / locations / manager address
│   ├── rsm-manager/            central management service (NestJS, port 16000)
│   │   ├── src/service/        MonitorService (cache + persistence) / GatewayService (reverse proxy) / AuthService / CryptoService
│   │   ├── src/controller/     Auth / Manager / AgentReport / AgentAuth
│   │   ├── src/module/OrmModule.ts   hand-written schema SQL + idempotent migrations
│   │   └── config.yaml         port / dataDir / aesKey / webDir / retention policy
│   └── rsm-app/                frontend (Expo Router, one codebase for Web + Android)
│       ├── src/app/(tabs)/     index (overview) / explore (files) / setting (settings)
│       ├── src/components/     LineChart / MonitorPanel / AppButton / AgentSelector / FilePreview
│       ├── src/rest/           RestHub (all API calls are centralised here)
│       └── android/            native project (generated by prebuild)
├── packages/
│   ├── rsm-shared-all/         types shared by all three ends + the unified response envelope R
│   └── rsm-shared-backend/     Nest decorators (InjectUser) / middleware / config loading
├── scripts/
│   ├── package.mjs             packaging entry point (manager / agent / app / all)
│   ├── patch-pdfjs.mjs         pdfjs patch (run automatically by postinstall)
│   └── sea/                    SEA binary build (sea-build.mjs / banner.cjs)
├── out/                        packaging artifacts (git-ignored)
└── .cache/node-bin/            per-platform Node binary cache (about 300 MB, speeds up packaging)
```

---

## Image

![核心](./img/核心.png)
![Docker](./img/docker.png)
![文件](./img/文件.png)
![设置](./img/设置.png)