import {Module} from "@nestjs/common";
import {TypeOrmModule} from "@nestjs/typeorm";
import path from "path";
import config from "../config/config.js";

@Module({
    imports: [
        TypeOrmModule.forRoot({
            type: 'better-sqlite3',
            database: path.join(config.app.dataDir, 'rsm.db'),
            enableWAL: true
        })
    ]
})
export class OrmModule {}