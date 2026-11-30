import fs from "fs";
import os from "node:os";
import path from "path";
import {load} from "js-yaml";
import {
    IsBoolean,
    IsInt,
    IsNotEmpty,
    Max,
    MaxLength,
    Min,
    ValidateNested,
    validateSync,
    ValidationError
} from "class-validator";
import {Type} from "class-transformer";
import {fileURLToPath} from "node:url";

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
}
class Configuration {
    @ValidateNested()
    @Type(() => AppConf)
    app: AppConf = new AppConf();
}

const configFilePath = process.env.MANAGER_CONF || path.join(__dirname, "..", "..", "config.yaml");

if (!fs.existsSync(configFilePath)) {
    throw new Error(`config file does not exist: ${configFilePath}`);
} else {
    console.log(`Use config file: ${configFilePath}`);
}

const conf = load(fs.readFileSync(configFilePath, "utf8")) as Configuration;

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