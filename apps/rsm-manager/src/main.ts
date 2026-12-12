import 'reflect-metadata';
import {NestFactory} from "@nestjs/core";
import {AppModule} from "./AppModule.js";
import {LoggingMiddleware} from "@rsm/shared-backend";
import {R, ResponseCode} from "@rsm/shared-all";
import config from "./config/config.js";
import bodyParser from "body-parser";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import type {NextFunction, Request, Response} from "express";
import {GatewayService} from "./service/GatewayService.js";
import {UserService} from "./service/UserService.js";
import {AuthService} from "./service/AuthService.js";

/** 免 JWT 的路径：登录、初始化、agent 认证与上报（agent 使用令牌鉴权） */
const PUBLIC_PATHS = new Set([
    '/api/auth/status',
    '/api/auth/publicKey',
    '/api/auth/setup',
    '/api/auth/login',
]);
const PUBLIC_PREFIXES = [
    '/api/agent/auth/',
    '/api/agent/report',
];

/** 是否为后端接口路径（/api/* 或 /agent/* 代理） */
function isBackendPath(path: string): boolean {
    return path.startsWith('/api/') || path === '/api'
        || path.startsWith('/agent/') || path === '/agent';
}

function isPublicPath(path: string): boolean {
    // 非后端路径一律放行：前端静态资源与 SPA 路由本身不含敏感数据，
    // 且登录页必须先能加载出来才能登录。
    if (!isBackendPath(path)) return true;
    if (PUBLIC_PATHS.has(path)) return true;
    return PUBLIC_PREFIXES.some(prefix => path.startsWith(prefix));
}

function extractToken(req: Request): string {
    const header = req.headers.authorization;
    if (header && header.startsWith('Bearer ')) {
        return header.slice(7).trim();
    }
    // 文件预览/下载由系统应用直接发起，无法携带 header，允许 /agent 使用查询参数
    if (req.path.startsWith('/agent')) {
        const raw = req.query?.access_token;
        return (Array.isArray(raw) ? String(raw[0] || '') : String(raw || '')).trim();
    }
    return '';
}

async function bootstrap() {
    const app = await NestFactory.create(AppModule, {
        bodyParser: false,
    });

    app.enableCors({
        origin: '*',
        // WebDAV 使用 PROPFIND / MKCOL / MOVE 等非标准方法，必须显式放行预检
        methods: ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE', 'OPTIONS', 'PROPFIND', 'MKCOL', 'MOVE', 'COPY', 'LOCK', 'UNLOCK'],
        allowedHeaders: ['Content-Type', 'Authorization', 'Depth', 'Destination', 'Overwrite', 'If', 'If-Match', 'X-Requested-With', 'rsm-agent-id'],
        exposedHeaders: ['DAV', 'ETag', 'Content-Length', 'Content-Type', 'Last-Modified'],
        maxAge: 86400,
    });

    app.use(LoggingMiddleware.create(app));

    // 实时接口禁用 HTTP 缓存：GET 响应默认带 ETag，响应体相同时浏览器会拿到 304 并
    // 复用旧数据，导致前端曲线看起来「不刷新」。所有后端接口一律 no-store。
    app.use((req: Request, res: Response, next: NextFunction) => {
        if (isBackendPath(req.path)) {
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
            res.setHeader('Pragma', 'no-cache');
            res.setHeader('Expires', '0');
            res.setHeader('Surrogate-Control', 'no-store');
        }
        next();
    });

    // JWT 认证：除公开路径外全部要求登录
    app.use(async (req: Request, res: Response, next: NextFunction) => {
        if (req.method === 'OPTIONS' || isPublicPath(req.path)) {
            next();
            return;
        }
        try {
            const token = extractToken(req);
            const payload = app.get(AuthService).verifyToken(token);
            if (!payload) {
                res.status(401).json(R.error(ResponseCode.UNAUTHORIZED, '未登录或登录已过期'));
                return;
            }
            const user = await app.get(UserService).getRep().findOne({where: {id: payload.userId}});
            if (!user) {
                res.status(401).json(R.error(ResponseCode.UNAUTHORIZED, '用户不存在'));
                return;
            }
            (req as any).userId = user.id;
            (req as any).curUser = user;
            next();
        } catch (e: any) {
            res.status(401).json(R.error(ResponseCode.UNAUTHORIZED, e?.message || '认证失败'));
        }
    });

    app.use('/agent', app.get(GatewayService).createMiddleware());

    app.use(bodyParser.json({limit: "10GB"}));
    app.use(bodyParser.urlencoded({ extended: true, limit: '10mb' }));

    // ===== 托管前端 Web 产物：访问根路径即进入界面 =====
    const webDir = path.resolve(process.cwd(), config.app.webDir || './web');
    const indexHtml = path.join(webDir, 'index.html');
    if (fs.existsSync(indexHtml)) {
        // 静态资源（JS/CSS/图片等）直接返回；index:false 让根路径走下面的 SPA fallback
        app.use(express.static(webDir, {
            index: false,
            // index.html 不缓存，避免发版后浏览器仍用旧页面
            setHeaders: (res, filePath) => {
                if (filePath.endsWith('index.html')) {
                    res.setHeader('Cache-Control', 'no-cache');
                }
            },
        }));
        // SPA fallback：非后端路径统一返回 index.html，交给前端路由处理
        app.use((req: Request, res: Response, next: NextFunction) => {
            if (req.method !== 'GET' && req.method !== 'HEAD') return next();
            if (isBackendPath(req.path)) return next();
            res.sendFile(indexHtml);
        });
        console.log(`Web UI served from: ${webDir}`);
    } else {
        console.log(`Web UI not found (${indexHtml}), running API only.`);
    }

    const port = config.app.port
    await app.listen(port);
    console.log(`RSM Manager running on http://0.0.0.0:${port}`);
}

bootstrap().then(() => {
    console.log('RSM Manager started successfully.');
});
