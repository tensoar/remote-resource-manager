import {Module, OnModuleInit} from "@nestjs/common";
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
export class OrmModule implements OnModuleInit {

    async onModuleInit() {
        const agentSql = `
            create table if not exists rsm_agent (
                id integer not null constraint rsm_agent_pk primary key autoincrement,
                name              TEXT               not null,
                ip                TEXT               not null,
                port              INTEGER default 80 not null,
                security_key_hash TEXT               not null,
                public_key        TEXT               not null,
                disabled          INTEGER,
                create_time       INTEGER
            )
        `;
    }

}