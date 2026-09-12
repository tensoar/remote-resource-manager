import {Logger, Module, OnModuleInit} from "@nestjs/common";
import {InjectDataSource, TypeOrmModule} from "@nestjs/typeorm";
import path from "path";
import config from "../config/config.js";
import {Agent} from "../entity/Agent.js";
import {DataSource} from "typeorm";
import {User} from "../entity/User.js";
import {UserService} from "../service/UserService.js";
import {AgentService} from "../service/AgentService.js";

@Module({
    imports: [
        TypeOrmModule.forRoot({
            type: 'better-sqlite3',
            database: path.join(config.app.dataDir, 'rsm.db'),
            enableWAL: true,
            synchronize: false,
            entities: [
                User,
                Agent
            ],
        }),
        TypeOrmModule.forFeature([
            User,
            Agent
        ])
    ],
    providers: [
        UserService,
        AgentService,
    ],
    exports: [
        UserService,
        AgentService,
    ]
})
export class OrmModule implements OnModuleInit {
    private readonly logger = new Logger("OrmModule");
    constructor(@InjectDataSource() private datasource: DataSource) {
    }

    async onModuleInit() {
        const dbInits = [
            {
                table: "rsm_user",
                initSql: `
                    create table if not exists rsm_user (
                        id integer not null constraint rsm_user_pk primary key autoincrement,
                        username          TEXT               not null,
                        password_hash     TEXT               not null,
                        email             TEXT,
                        create_time       INTEGER
                    );
                `
            },
            {
                table: "rsm_agent",
                initSql: `
                    create table if not exists rsm_agent (
                        id integer not null constraint rsm_agent_pk primary key autoincrement,
                        user_id integer not null constraint rsm_agent_fk__user_id references rsm_user,
                        name              TEXT               not null,
                        ip                TEXT               not null,
                        port              INTEGER default 80 not null,
                        security_key_hash TEXT               not null,
                        public_key        TEXT               not null,
                        disabled          INTEGER,
                        create_time       INTEGER
                    );
                `
            }
        ]

        this.logger.log(`check database structure ...`)
        const queryRunner = this.datasource.createQueryRunner();
        await queryRunner.connect();
        this.logger.log(`database connected ...`);
        try {
            await queryRunner.startTransaction();
            for (const toInit of dbInits) {
                if (!await queryRunner.hasTable(toInit.table)) {
                    this.logger.log(`create table ${toInit.table} ...`);
                    await queryRunner.query(toInit.initSql);
                    this.logger.log(`table ${toInit.table} was created successfully ...`);
                }
            }
            await queryRunner.commitTransaction();
        } catch (err) {
            await queryRunner.rollbackTransaction();
            this.logger.error(`database check error: ${err}`);
            throw err;
        } finally {
            this.logger.log(`database ok ...`);
            await queryRunner.release();
        }
    }

}