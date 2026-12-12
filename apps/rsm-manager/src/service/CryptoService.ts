import {Injectable} from "@nestjs/common";
import {createCipheriv, createDecipheriv, randomBytes} from "node:crypto";
import config from "../config/config.js";

const ALGORITHM = 'aes-256-gcm';
const VERSION = 'v1';

/**
 * AES-256-GCM 加解密。
 * 密钥来自 manager config.yaml 的 app.aesKey（启动时已校验为 32 字节）。
 * 密文格式：v1:<iv-base64>:<authTag-base64>:<cipher-base64>
 */
@Injectable()
export class CryptoService {
    private readonly key = Buffer.from(config.app.aesKey, 'ascii');

    encrypt(plain: string): string {
        const iv = randomBytes(12);
        const cipher = createCipheriv(ALGORITHM, this.key, iv);
        const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
        return [VERSION, iv.toString('base64'), cipher.getAuthTag().toString('base64'), encrypted.toString('base64')].join(':');
    }

    decrypt(payload: string): string {
        const [version, iv, tag, data] = (payload || '').split(':');
        if (version !== VERSION || !iv || !tag || !data) {
            throw new Error('invalid encrypted payload');
        }
        const decipher = createDecipheriv(ALGORITHM, this.key, Buffer.from(iv, 'base64'));
        decipher.setAuthTag(Buffer.from(tag, 'base64'));
        return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8');
    }
}
