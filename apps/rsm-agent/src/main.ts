import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Logger } from '@nestjs/common';
import { v2 as webdav } from 'webdav-server';
import { AppModule } from './AppModule.js';
import config from "./config/config.js";
import { LoggingMiddleware } from "@rsm/shared-backend";

async function bootstrap() {
    // 关闭 Nest 默认 body 解析：WebDAV 的 PUT/PROPFIND 必须在中间件中拿到原始请求体，
    // 否则 JSON 等类型的文件上传会被 body-parser 提前消费。
    const app = await NestFactory.create(AppModule, {bodyParser: false});

    // 启用 WebDAV，并配置 HTTP Basic 鉴权
    const userManager = new webdav.SimpleUserManager();
    const username = config.app.webDAV.username;
    const password = config.app.webDAV.password;
    userManager.addUser(username, password, true);

    const httpAuthentication = new webdav.HTTPBasicAuthentication(userManager, 'RSM-Agent-WebDAV');

    const webdavServer = new webdav.WebDAVServer({
        httpAuthentication,
        requireAuthentification: true,
    });

    for (const location of config.app.locations) {
        Logger.log(`Mount webDAV path: ${location.path} to /${location.alias}`);
        const status = webdavServer.setFileSystemSync(`/${location.alias.trim()}`, new webdav.PhysicalFileSystem(location.path.trim()));
        if (!status) {
            Logger.error(`Mount webDAV path: ${location.alias} failed ...`);
            process.exit(1);
        }
    }
    app.use(LoggingMiddleware.create(app))
    app.use(webdav.extensions.express("/webdav", webdavServer));
    const port = config.app.port
    await app.listen(port);
    console.log(`RSM Agent running on http://0.0.0.0:${port}`);
}

bootstrap().then(() => {
    console.log('Agent started successfully.');
});