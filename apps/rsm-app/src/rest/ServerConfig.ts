import {Platform} from "react-native";
import Constants from "expo-constants";
import {buildHttpBaseUrl} from "@rsm/shared-all";
import {AppStorage} from "@/util/AppStorage";

/**
 * Manager 服务地址配置。
 * 登录页可修改，保存在本地（Web localStorage / 原生文件），所有请求都使用该地址。
 */

const STORAGE_KEY = "rsm.manager.baseUrl";
const DEFAULT_PORT = 16000;

let cached: string | null = null;

/** Web 端由 manager 托管，API 与页面同源，无需用户配置地址 */
function webBaseUrl(): string {
    const loc = (globalThis as any).location;
    if (!loc?.origin) return "";
    // Expo / Metro 开发服务器只提供前端，API 仍在 manager 默认端口
    if (loc.port === "8081" || loc.port === "8082" || loc.port === "19006") {
        return `${loc.protocol}//${loc.hostname}:${DEFAULT_PORT}`;
    }
    return loc.origin;
}

/** 默认地址：原生优先使用 Metro 开发机地址（manager 通常同机） */
function defaultBaseUrl(): string {
    if (Platform.OS === "web") return webBaseUrl();
    const hostUri = Constants.expoConfig?.hostUri || "";
    const host = hostUri.split(":")[0];
    if (host && host !== "localhost" && host !== "127.0.0.1") {
        return buildHttpBaseUrl(host, DEFAULT_PORT);
    }
    return buildHttpBaseUrl("localhost", DEFAULT_PORT);
}

export const ServerConfig = {
    /** 当前生效的 manager 基础地址 */
    getBaseUrl(): string {
        // Web 端固定使用页面同源地址，不受本地配置影响
        if (Platform.OS === "web") return webBaseUrl();
        if (!cached) {
            cached = AppStorage.get(STORAGE_KEY) || defaultBaseUrl();
        }
        return cached;
    },

    /** 用户是否手动配置过地址（仅原生端有意义） */
    hasStoredBaseUrl(): boolean {
        if (Platform.OS === "web") return false;
        return !!AppStorage.get(STORAGE_KEY);
    },

    setBaseUrl(url: string) {
        // 仅手机 App 需要配置 manager 地址
        if (Platform.OS === "web") return;
        cached = url;
        AppStorage.set(STORAGE_KEY, url);
    },

    getDefaultBaseUrl: defaultBaseUrl,
};
