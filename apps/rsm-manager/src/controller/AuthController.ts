import {Body, Controller, Get, Inject, Post, Req} from "@nestjs/common";
import {R} from "@rsm/shared-all";
import type {AuthedRequest} from "@rsm/shared-backend";
import {AuthService} from "../service/AuthService.js";
import {UserService} from "../service/UserService.js";

/**
 * 管理员认证接口。
 * /status、/setup、/login 免登录；/me 需要 JWT。
 */
@Controller('/api/auth')
export class AuthController {
    constructor(
        @Inject(AuthService) private readonly authService: AuthService,
        @Inject(UserService) private readonly userService: UserService,
    ) {
    }

    /** 是否需要进行首次管理员初始化 */
    @Get('/status')
    async status() {
        const count = await this.authService.countUsers();
        return R.ok({needsSetup: count === 0});
    }

    /**
     * 获取登录密码加密公钥与一次性 nonce。
     * 客户端用 RSA 公钥加密 nonce + 密码后再提交，避免明文传输。
     */
    @Get('/publicKey')
    async publicKey() {
        return R.ok(this.authService.issueLoginChallenge());
    }

    /** 首次启动设置管理员账号 */
    @Post('/setup')
    async setup(@Body() body: {username?: string; encryptedPassword?: string; email?: string}) {
        if (await this.authService.countUsers() > 0) {
            return R.fail('系统已初始化，请直接登录');
        }
        const username = (body?.username || '').trim();
        const password = this.authService.decryptLoginSecret(body?.encryptedPassword || '');
        if (!username) return R.fail('用户名不能为空');
        if (password === null) return R.fail('密码解密失败，请刷新页面后重试');
        if (password.length < 6) return R.fail('密码长度不能少于 6 位');
        const user = await this.authService.createUser(username, password, (body?.email || '').trim());
        return R.ok({
            token: this.authService.signToken(user),
            user: this.authService.sanitizeUser(user),
        });
    }

    @Post('/login')
    async login(@Body() body: {username?: string; encryptedPassword?: string}) {
        const username = (body?.username || '').trim();
        const password = this.authService.decryptLoginSecret(body?.encryptedPassword || '');
        if (!username || password === null || !password) return R.fail('用户名或密码错误');
        const user = await this.authService.findUserByName(username);
        if (!user || !this.authService.verifyPassword(password, user.passwordHash)) {
            return R.fail('用户名或密码错误');
        }
        return R.ok({
            token: this.authService.signToken(user),
            user: this.authService.sanitizeUser(user),
        });
    }

    /** 修改当前管理员密码 */
    @Post('/changePassword')
    async changePassword(
        @Req() req: AuthedRequest,
        @Body() body: {encryptedOldPassword?: string; encryptedNewPassword?: string},
    ) {
        const oldPassword = this.authService.decryptLoginSecret(body?.encryptedOldPassword || '');
        const newPassword = this.authService.decryptLoginSecret(body?.encryptedNewPassword || '');
        if (oldPassword === null || newPassword === null) return R.fail('密码解密失败，请重试');
        if (newPassword.length < 6) return R.fail('新密码长度不能少于 6 位');
        const user = await this.userService.getRep().findOne({where: {id: req.userId}});
        if (!user) return R.error(1401, '登录状态已失效');
        if (!this.authService.verifyPassword(oldPassword, user.passwordHash)) {
            return R.fail('原密码错误');
        }
        user.passwordHash = this.authService.hashPassword(newPassword);
        await this.userService.getRep().save(user);
        return R.ok(true);
    }

    @Get('/me')
    async me(@Req() req: AuthedRequest) {
        const user = await this.userService.getRep().findOne({where: {id: req.userId}});
        if (!user) return R.error(1401, '登录状态已失效');
        return R.ok(this.authService.sanitizeUser(user));
    }
}
