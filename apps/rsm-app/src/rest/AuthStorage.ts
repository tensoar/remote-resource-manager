import {AppStorage} from "@/util/AppStorage";

const STORAGE_KEY = "rsm.auth.token";

/** JWT 持久化：Web 使用 localStorage，原生使用本地文件 */
export const AuthStorage = {
    getToken(): string | null {
        return AppStorage.get(STORAGE_KEY);
    },

    setToken(token: string) {
        AppStorage.set(STORAGE_KEY, token);
    },

    clear() {
        AppStorage.remove(STORAGE_KEY);
    },
};
