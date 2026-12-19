import React, {createContext, useCallback, useContext, useEffect, useState} from "react";
import type {IAuthResult, IAuthUser} from "@/rest";
import {AuthStorage, RestHub, ServerConfig} from "@/rest";
import {MessageHub, MessagePayload} from "@/util";

interface AuthActionResult {
    ok: boolean;
    msg?: string;
}

interface AuthContextValue {
    token: string | null;
    user: IAuthUser | null;
    loading: boolean;
    needsSetup: boolean;
    /**
     * 登录态变更计数：登录 / 初始化 / 退出 / 失效都会 +1。
     * 路由守卫依赖它，保证「token 已是 null 时再点退出登录」也能重新触发跳转判定。
     */
    authEpoch: number;
    /** 当前 manager 基础地址 */
    serverBaseUrl: string;
    /** 修改 manager 地址（会清理旧地址下的登录态） */
    changeServer: (url: string) => void;
    login: (username: string, password: string) => Promise<AuthActionResult>;
    setup: (username: string, password: string, email?: string) => Promise<AuthActionResult>;
    logout: () => void;
}

const AuthContext = createContext<AuthContextValue>({
    token: null,
    user: null,
    loading: true,
    needsSetup: false,
    authEpoch: 0,
    serverBaseUrl: ServerConfig.getBaseUrl(),
    changeServer: () => {},
    login: async () => ({ok: false}),
    setup: async () => ({ok: false}),
    logout: () => {},
});

export function AuthProvider({children}: {children: React.ReactNode}) {
    const [token, setToken] = useState<string | null>(() => AuthStorage.getToken());
    const [user, setUser] = useState<IAuthUser | null>(null);
    const [loading, setLoading] = useState(true);
    const [needsSetup, setNeedsSetup] = useState(false);
    const [authEpoch, setAuthEpoch] = useState(0);
    const [serverBaseUrl, setServerBaseUrl] = useState(() => ServerConfig.getBaseUrl());

    const bumpEpoch = useCallback(() => setAuthEpoch(e => e + 1), []);

    const applyAuth = useCallback((result: IAuthResult) => {
        AuthStorage.setToken(result.token);
        setToken(result.token);
        setUser(result.user);
        setNeedsSetup(false);
        bumpEpoch();
    }, [bumpEpoch]);

    const logout = useCallback(() => {
        AuthStorage.clear();
        setToken(null);
        setUser(null);
        // 必须 bump：token 已经是 null 时 setToken(null) 传入相同值，
        // React 会直接 bailout 不重渲染，路由守卫的 effect 也就不会重跑，
        // 表现为「点击退出登录没有任何反应」。
        bumpEpoch();
    }, [bumpEpoch]);

    /** 切换 manager 地址：保存后清理登录态，并重新查询目标服务的初始化状态 */
    const changeServer = useCallback((url: string) => {
        if (url === ServerConfig.getBaseUrl()) return;
        ServerConfig.setBaseUrl(url);
        AuthStorage.clear();
        setToken(null);
        setUser(null);
        setNeedsSetup(false);
        setServerBaseUrl(url);
        bumpEpoch();
    }, [bumpEpoch]);

    // 启动或切换服务地址时查询初始化状态并校验本地 JWT
    useEffect(() => {
        let alive = true;
        setLoading(true);
        (async () => {
            try {
                const status = await RestHub.getAuthStatus();
                if (alive && status.isOk()) {
                    setNeedsSetup(!!status.data?.needsSetup);
                }
                const stored = AuthStorage.getToken();
                if (stored) {
                    const me = await RestHub.me();
                    if (!alive) return;
                    if (me.isOk() && me.data) {
                        setUser(me.data);
                        setToken(stored);
                    } else {
                        // 登录态无效：统一走 logout，保证清 token 与触发跳转判定同时生效
                        logout();
                    }
                }
            } catch (e) {
                // 任何异常都不能让界面卡在 loading：按登录态无效处理
                console.warn('auth bootstrap failed', e);
                if (alive) logout();
            } finally {
                if (alive) setLoading(false);
            }
        })();
        return () => {
            alive = false;
        };
    }, [serverBaseUrl, logout]);

    // 接口返回 401 时由 AxiosWrapper 发出 logout，这里统一清理登录态
    useEffect(() => {
        const handler = (payload: MessagePayload) => {
            if (payload.type === 'action' && payload.actionType === 'logout') {
                logout();
            }
        };
        MessageHub.on(handler);
        return () => MessageHub.remove(handler);
    }, [logout]);

    const login = useCallback(async (username: string, password: string): Promise<AuthActionResult> => {
        const res = await RestHub.login(username, password);
        if (!res.isOk() || !res.data) return {ok: false, msg: res.msg};
        applyAuth(res.data);
        return {ok: true};
    }, [applyAuth]);

    const setup = useCallback(async (username: string, password: string, email?: string): Promise<AuthActionResult> => {
        const res = await RestHub.setup(username, password, email);
        if (!res.isOk() || !res.data) return {ok: false, msg: res.msg};
        applyAuth(res.data);
        return {ok: true};
    }, [applyAuth]);

    const value: AuthContextValue = {
        token,
        user,
        loading,
        needsSetup,
        authEpoch,
        serverBaseUrl,
        changeServer,
        login,
        setup,
        logout,
    };

    return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
    return useContext(AuthContext);
}
