import fs from "node:fs";

/** class-validator ValidationError 的结构化子集，避免共享包依赖 class-validator */
export interface ValidationErrorLike {
    property: string;
    constraints?: Record<string, string>;
    children?: ValidationErrorLike[];
}

/**
 * 读取配置文件：优先使用环境变量指定的路径，否则使用默认路径。
 * manager / agent 的配置加载共用。
 */
export function readConfigFile(envKey: string, defaultPath: string): {filePath: string; text: string} {
    const filePath = process.env[envKey] || defaultPath;
    if (!fs.existsSync(filePath)) {
        throw new Error(`config file does not exist: ${filePath}`);
    }
    console.log(`Use config file: ${filePath}`);
    return {filePath, text: fs.readFileSync(filePath, "utf8")};
}

/** 递归收集校验错误文本 */
export function formatValidationErrors(errors?: ValidationErrorLike[]): string[] {
    const result: string[] = [];
    const walk = (list?: ValidationErrorLike[]) => {
        for (const error of list || []) {
            if (error.constraints) {
                result.push(`[${error.property}] ${Object.values(error.constraints).join("; ")}`);
            }
            walk(error.children);
        }
    };
    walk(errors);
    return result;
}

/** 以树形结构打印校验错误（保持原有控制台输出格式） */
export function printValidationErrors(errors?: ValidationErrorLike[]): void {
    for (const line of formatValidationErrors(errors)) {
        console.log(`-> ${line}`);
    }
}
