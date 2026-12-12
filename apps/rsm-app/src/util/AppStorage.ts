import {Platform} from "react-native";
import {File, Paths} from "expo-file-system";

/**
 * 应用本地键值存储：
 * - Web：localStorage
 * - 原生：document 目录下的 JSON 文件（同步读写，启动即可用）
 */

const FILE_NAME = "rsm-app-storage.json";
let nativeCache: Record<string, string> | null = null;

function webStorage(): Storage | null {
    try {
        const storage = (globalThis as any).localStorage;
        return storage ? storage as Storage : null;
    } catch {
        return null;
    }
}

function readNative(): Record<string, string> {
    if (nativeCache) return nativeCache;
    try {
        const file = new File(Paths.document, FILE_NAME);
        nativeCache = file.exists ? JSON.parse(file.textSync()) : {};
        if (!nativeCache || typeof nativeCache !== "object") nativeCache = {};
    } catch {
        nativeCache = {};
    }
    return nativeCache;
}

function writeNative(data: Record<string, string>) {
    nativeCache = data;
    try {
        const file = new File(Paths.document, FILE_NAME);
        if (!file.exists) file.create({intermediates: true});
        file.write(JSON.stringify(data));
    } catch {
        // 忽略持久化失败，内存缓存仍然有效
    }
}

export const AppStorage = {
    get(key: string): string | null {
        if (Platform.OS === "web") {
            try {
                return webStorage()?.getItem(key) ?? null;
            } catch {
                return null;
            }
        }
        return readNative()[key] ?? null;
    },

    set(key: string, value: string) {
        if (Platform.OS === "web") {
            try {
                webStorage()?.setItem(key, value);
            } catch {
                // 忽略持久化失败
            }
            return;
        }
        writeNative({...readNative(), [key]: value});
    },

    remove(key: string) {
        if (Platform.OS === "web") {
            try {
                webStorage()?.removeItem(key);
            } catch {
                // ignore
            }
            return;
        }
        const data = {...readNative()};
        delete data[key];
        writeNative(data);
    },
};
