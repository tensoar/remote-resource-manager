import {INestApplication, Logger} from "@nestjs/common";
import type { Request, Response, NextFunction } from 'express';

export class LoggingMiddleware {
    private static readonly logger = new Logger("LoggingMiddleware");

    static create(_app: INestApplication) {
        return async (req: Request, res: Response, next: NextFunction) => {
            const startTs = Date.now();
            const { method, url } = req;
            const isWebdav = url.startsWith("/webdav");
            const contextType = isWebdav ? 'WebDav' : 'HTTP';
            LoggingMiddleware.logger.log(`[Request-${contextType}] ${method} ==> ${url}`);
            res.on('finish', () => {
                LoggingMiddleware.logger.log(`[Response-${contextType}] ${method} <== ${url} ${(Date.now() - startTs) / 1000}s`)
            });
            next();
        }
    }
}
