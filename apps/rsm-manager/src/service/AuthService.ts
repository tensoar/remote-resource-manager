import {Inject, Injectable, Logger} from "@nestjs/common";
import {
    constants,
    createHmac,
    generateKeyPairSync,
    privateDecrypt,
    randomBytes,
    scryptSync,
    timingSafeEqual,
} from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import config from "../config/config.js";
import {UserService} from "./UserService.js";
import {User} from "../entity/User.js";

export interface IJwtPayload {
    userId: number;
    username: string;
}

const JWT_EXPIRES_SEC = 7 * 24 * 60 * 60;
/** 登录加密挑战（一次性 nonce）有效期 */
const LOGIN_CHALLENGE_TTL_MS = 2 * 60 * 1000;

function b64url(input: Buffer | string): string {
    return Buffer.from(input).toString('base64')
        .replace(/=/g, '')
        .replace(/\+/g, '-')
        .replace(/\//g, '_');
}

function fromB64url(input: string): Buffer {
    return Buffer.from(input.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
}

/**
 * 管理员认证：密码 scrypt 加盐哈希 + 自实现 HS256 JWT。
 * JWT 密钥首次启动生成并持久化到 dataDir，重启后登录态保持有效。
 */
@Injectable()
export class AuthService {
    private readonly logger = new Logger("AuthService");
    private readonly secret: string;
    /** 登录密码传输加密密钥（进程内临时密钥，重启后自动更换） */
    private readonly loginKeyPair = generateKeyPairSync('rsa', {modulusLength: 2048});
    /** 已签发的一次性登录挑战：nonce -> 过期时间 */
    private readonly loginNonces = new Map<string, number>();

    constructor(@Inject(UserService) private readonly userService: UserService) {
        this.secret = this.loadOrCreateSecret();
    }

    private loadOrCreateSecret(): string {
        try {
            const file = path.join(config.app.dataDir, '.jwt-secret');
            if (fs.existsSync(file)) {
                const content = fs.readFileSync(file, 'utf8').trim();
                if (content) return content;
            }
            const secret = randomBytes(48).toString('hex');
            fs.writeFileSync(file, secret, {mode: 0o600});
            this.logger.log('JWT secret generated');
            return secret;
        } catch (e: any) {
            this.logger.warn(`load JWT secret failed, use in-memory secret: ${e?.message}`);
            return randomBytes(48).toString('hex');
        }
    }

    hashPassword(password: string): string {
        const salt = randomBytes(16).toString('hex');
        const hash = scryptSync(password, salt, 64).toString('hex');
        return `scrypt$${salt}$${hash}`;
    }

    /**
     * 签发登录加密挑战：返回 RSA 公钥（JWK）与一次性 nonce。
     * 客户端用公钥加密 `nonce + "\n" + 密码`，密码不再以明文出现在请求体中。
     */
    issueLoginChallenge() {
        const jwk = this.loginKeyPair.publicKey.export({format: 'jwk'}) as {n: string; e: string};
        const nonce = randomBytes(18).toString('base64url');
        const now = Date.now();
        for (const [key, expireAt] of this.loginNonces) {
            if (expireAt < now) this.loginNonces.delete(key);
        }
        this.loginNonces.set(nonce, now + LOGIN_CHALLENGE_TTL_MS);
        return {n: jwk.n, e: jwk.e, nonce, expiresInSec: Math.floor(LOGIN_CHALLENGE_TTL_MS / 1000)};
    }

    /**
     * 解密登录请求中的密码。
     * @returns 明文密码；解密失败、nonce 无效/已使用/过期时返回 null。
     */
    decryptLoginSecret(encryptedBase64: string): string | null {
        if (!encryptedBase64) return null;
        try {
            const raw = privateDecrypt({
                key: this.loginKeyPair.privateKey,
                padding: constants.RSA_PKCS1_PADDING,
            }, Buffer.from(encryptedBase64, 'base64')).toString('utf8');
            const index = raw.indexOf('\n');
            if (index <= 0) return null;
            const nonce = raw.slice(0, index);
            const secret = raw.slice(index + 1);
            const expireAt = this.loginNonces.get(nonce);
            if (!expireAt || expireAt < Date.now()) {
                return null;
            }
            // 一次性使用，防止密文被重放
            this.loginNonces.delete(nonce);
            return secret;
        } catch {
            return null;
        }
    }

    verifyPassword(password: string, stored: string): boolean {
        const parts = (stored || '').split('$');
        if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
        try {
            const actual = scryptSync(password, parts[1], 64);
            const expected = Buffer.from(parts[2], 'hex');
            return actual.length === expected.length && timingSafeEqual(actual, expected);
        } catch {
            return false;
        }
    }

    signToken(user: User): string {
        const header = b64url(JSON.stringify({alg: 'HS256', typ: 'JWT'}));
        const now = Math.floor(Date.now() / 1000);
        const payload = b64url(JSON.stringify({
            sub: user.id,
            username: user.username,
            iat: now,
            exp: now + JWT_EXPIRES_SEC,
        }));
        const signature = b64url(createHmac('sha256', this.secret).update(`${header}.${payload}`).digest());
        return `${header}.${payload}.${signature}`;
    }

    verifyToken(token: string): IJwtPayload | null {
        if (!token) return null;
        const parts = token.split('.');
        if (parts.length !== 3) return null;
        const [header, payload, signature] = parts;
        const expected = createHmac('sha256', this.secret).update(`${header}.${payload}`).digest();
        try {
            const actual = fromB64url(signature);
            if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
            const data = JSON.parse(fromB64url(payload).toString('utf8'));
            if (!data?.sub || typeof data.exp !== 'number' || data.exp * 1000 < Date.now()) return null;
            return {userId: Number(data.sub), username: String(data.username || '')};
        } catch {
            return null;
        }
    }

    async countUsers(): Promise<number> {
        return this.userService.getRep().count();
    }

    async findUserByName(username: string): Promise<User | null> {
        return this.userService.getRep().findOne({where: {username}});
    }

    async createUser(username: string, password: string, email: string = ''): Promise<User> {
        const user = new User();
        user.username = username;
        user.passwordHash = this.hashPassword(password);
        user.email = email;
        user.createTime = Date.now();
        return this.userService.getRep().save(user);
    }

    sanitizeUser(user: User) {
        return {
            id: user.id,
            username: user.username,
            email: user.email,
            createTime: user.createTime,
        };
    }
}
