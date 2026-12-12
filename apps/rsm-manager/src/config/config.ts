import fs from "fs";
import path from "path";
import {load} from "js-yaml";
import {
    IsInt,
    IsNotEmpty,
    Max,
    Min,
    ValidateNested,
} from "class-validator";
import {Type} from "class-transformer";
import {fileURLToPath} from "node:url";
import {readConfigFile} from "@rsm/shared-backend";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export class AppConf {
    @IsInt({message: "App port must be Integer"})
    @Min(1024, {message: "App port must greater than 1024"})
    @Max(65535, {message: "App port must less than 65535"})
    port: number = 16000;

    @IsNotEmpty({message: "username cannot be empty"})
    username: string = "";

    @IsNotEmpty({message: "password cannot be empty"})
    password: string = "";

    @IsNotEmpty({message: "data dir cannot be empty"})
    dataDir: string = "";

    @IsInt({message: "collect interval must be Integer"})
    collectIntervalSec: number = 2;

    @IsInt({message: "second-level retention must be Integer"})
    secondRetentionDays: number = 1;

    @IsInt({message: "minute-level retention must be Integer"})
    minuteRetentionDays: number = 7;

    @IsInt({message: "three-minute-level retention must be Integer"})
    threeMinuteRetentionDays: number = 30;

    /** AES-256 密钥：必须为 32 字节的英文字母、数字或符号（不含空格/中文） */
    @IsNotEmpty({message: "aes key cannot be empty"})
    aesKey: string = "";

    /**
     * 前端 Web 静态资源目录（Expo web 构建产物）。
     * 相对路径按进程工作目录解析；目录不存在则跳过托管，仅提供 API。
     */
    webDir: string = "./web";
}
class Configuration {
    @ValidateNested()
    @Type(() => AppConf)
    app: AppConf = new AppConf();
}

const {filePath: configFilePath, text: configText} = readConfigFile(
    'MANAGER_CONF',
    path.join(__dirname, "..", "..", "config.yaml"),
);

const conf = load(configText) as Configuration;

// AES-256 密钥校验：32 个可打印 ASCII 字符（英文字母、数字或符号，不含空格/中文）
const aesKey = conf.app?.aesKey || '';
const isValidAesKey = /^[\x21-\x7E]{32}$/.test(aesKey) && Buffer.byteLength(aesKey, 'utf8') === 32;
if (!isValidAesKey) {
    console.error(
        `[配置错误] app.aesKey 必须是 32 字节的英文字母、数字或符号（不能包含空格、中文），` +
        `当前长度 ${Buffer.byteLength(aesKey, 'utf8')} 字节。请修改配置文件后重启 manager。`
    );
    process.exit(1);
}

if (process.env.NODE_ENV === "development") {
    const projectDataDir = path.join(__dirname, "..", "..", "data");
    console.log(`development env, set data dir to project path: ${configFilePath} ...`);
    conf.app.dataDir = projectDataDir;
}

if (!fs.existsSync(conf.app.dataDir)) {
    console.log(`data dir does not exist: ${conf.app.dataDir}, will create it ...`);
    fs.mkdirSync(conf.app.dataDir);
    console.log(`${conf.app.dataDir} has been created ...`);
}

export default conf;