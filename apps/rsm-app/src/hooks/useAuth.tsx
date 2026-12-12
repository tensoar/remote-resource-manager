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
    const [serverBaseUrl, setServerBaseUrl] = useState(() => ServerConfig.getBaseUrl());

    const applyAuth = useCallback((result: IAuthResult) => {
        AuthStorage.setToken(result.token);
        setToken(result.token);
        setUser(result.user);
        setNeedsSetup(false);
    }, []);

    const logout = useCallback(() => {
        AuthStorage.clear();
        setToken(null);
        setUser(null);
    }, []);

    /** 切换 manager 地址：保存后清理登录态，并重新查询目标服务的初始化状态 */
    const changeServer = useCallback((url: string) => {
        if (url === ServerConfig.getBaseUrl()) return;
        ServerConfig.setBaseUrl(url);
        AuthStorage.clear();
        setToken(null);
        setUser(null);
        setNeedsSetup(false);
        setServerBaseUrl(url);
    }, []);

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
                        AuthStorage.clear();
                        setToken(null);
                    }
                }
            } finally {
                if (alive) setLoading(false);
            }
        })();
        return () => {
            alive = false;
        };
    }, [serverBaseUrl]);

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
