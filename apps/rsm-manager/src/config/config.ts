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

export class AppConf {
    @IsInt({message: "App port must be Integer"})
    @Min(1024, {message: "App port must greater than 1024"})
    @Max(65535, {message: "App port must less than 65535"})
    port: number = 16000;

    @IsNotEmpty({message: "username cannot be empty"})
    username: string = "";

    @IsNotEmpty({message: "password cannot be empty"})
    password: string = "";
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

export default conf;