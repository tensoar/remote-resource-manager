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
import {plainToClass, Type} from "class-transformer";
import {fileURLToPath} from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

class WebDAVConf {
    @IsNotEmpty({message: "Web dav username cannot be empty"})
    username: string = "";

    @IsNotEmpty({message: "Web dav password cannot be empty"})
    password: string = "";
}

class LocationConf {
    @IsNotEmpty({message: "Location path cannot be empty"})
    path: string = "";

    @MaxLength(30, {message: "Location alias cannot be longer than 30 characters"})
    alias: string = "";

    @IsBoolean({message: "Location readonly flag must be boolean"})
    readonly: boolean = true;

    @IsBoolean({message: "Location enableCache flag must be boolean"})
    enableCache: boolean = false;
}

export class AppConf {
    @IsInt({message: "App port must be Integer"})
    @Min(1024, {message: "App port must greater than 1024"})
    @Max(65535, {message: "App port must less than 65535"})
    port: number = 16700;

    @IsNotEmpty({message: "public key cannot be empty"})
    publicKey: string = "";

    @ValidateNested()
    @Type(() => WebDAVConf)
    webDAV: WebDAVConf = new WebDAVConf();

    @ValidateNested()
    @Type(() => LocationConf)
    locations: LocationConf[] = [];
}

class ManagerConf {
    @IsNotEmpty({message: "Manager host cannot be empty"})
    host: string = "";

    @IsInt({message: "Manager port must be Integer"})
    @Min(1024, {message: "Manager port must greater than 1024"})
    @Max(65535, {message: "Manager port must less than 65535"})
    port: number = 16000;

    @IsBoolean({message: "Use https flag must be boolean"})
    useHttps: boolean = false;

    @IsInt({message: "Report interval must be Integer"})
    @Min(1, {message: "Report interval must greater than 0"})
    reportIntervalSec: number = 2;
}

class DockerConf {
    @IsBoolean({message: "Docker enabled flag must be boolean"})
    enabled: boolean = false;

    @IsNotEmpty({message: "Docker connection type cannot be empty"})
    connectionType: string = "socket";

    @IsNotEmpty({message: "Docker endpoint cannot be empty"})
    endpoint: string = "/var/run/docker.sock";
}

class Configuration  {
    @ValidateNested()
    @Type(() => AppConf)
    app: AppConf = new AppConf();

    @ValidateNested()
    @Type(() => ManagerConf)
    manager: ManagerConf = new ManagerConf();

    @ValidateNested()
    @Type(() => DockerConf)
    docker: DockerConf = new DockerConf();
}

function plainConsoleValidationErrors(errors: ValidationError[] | undefined) {
    if (!errors || errors.length === 0) {
        return [];
    }
    for (const error of errors) {
        if (error.constraints) {
            console.log(`-> [${error.property}] ${Object.values(error.constraints).join("; ")}`);
        }
        plainConsoleValidationErrors(error.children)
    }
}

const configFilePath = process.env.AGENT_CONF || path.join(__dirname, "..", "..", "config.yaml");

if (!fs.existsSync(configFilePath)) {
    throw new Error(`config file does not exist: ${configFilePath}`);
} else {
    console.log(`Use config file: ${configFilePath}`);
}

const conf = load(fs.readFileSync(configFilePath, "utf8")) as Configuration;

for (const location of conf.app.locations) {
    if (location.path.startsWith("~")) {
        location.path = location.path.replace("~", os.homedir());
    }
}

const errors = validateSync(plainToClass(Configuration, conf));
if (errors.length > 0) {
    plainConsoleValidationErrors(errors);
    throw new Error("Configuration check errored.")
}

export default conf;
