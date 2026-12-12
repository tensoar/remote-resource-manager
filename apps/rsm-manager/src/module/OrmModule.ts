import {Logger, Module, OnModuleInit} from "@nestjs/common";
import {InjectDataSource, TypeOrmModule} from "@nestjs/typeorm";
import path from "path";
import config from "../config/config.js";
import {Agent} from "../entity/Agent.js";
import {DataSource} from "typeorm";
import {User} from "../entity/User.js";
import {MetricData} from "../entity/MetricData.js";
import {Setting} from "../entity/Setting.js";
import {AgentWebdavCredential} from "../entity/AgentWebdavCredential.js";
import {UserService} from "../service/UserService.js";
import {AgentService} from "../service/AgentService.js";
import {MonitorService} from "../service/MonitorService.js";
import {SettingService} from "../service/SettingService.js";
import {CryptoService} from "../service/CryptoService.js";

/**
 * SEA（单文件二进制）环境下 require() 只允许内置模块，
 * TypeORM 内部 PlatformTools.load('better-sqlite3') 会失败。
 * 打包时由 SEA banner 预加载驱动并挂到 globalThis，这里优先使用它。
 */
const injectedSqliteDriver = (globalThis as any).__RSM_SQLITE_DRIVER__;

@Module({
    imports: [
        TypeOrmModule.forRoot({
            type: 'better-sqlite3',
            database: path.join(config.app.dataDir, 'rsm.db'),
            enableWAL: true,
            synchronize: false,
            // 仅在 SEA 环境下注入（普通 node 运行时为 undefined，走 TypeORM 默认加载）
            ...(injectedSqliteDriver ? {driver: injectedSqliteDriver} : {}),
            entities: [
                User,
                Agent,
                MetricData,
                Setting,
                AgentWebdavCredential
            ],
        }),
        TypeOrmModule.forFeature([
            User,
            Agent,
            MetricData,
            Setting,
            AgentWebdavCredential
        ])
    ],
    providers: [
        UserService,
        AgentService,
        MonitorService,
        SettingService,
        CryptoService,
    ],
    exports: [
        UserService,
        AgentService,
        MonitorService,
        SettingService,
        CryptoService,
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
                        port              INTEGER default 16700 not null,
                        token             TEXT               not null,
                        private_key       TEXT               not null,
                        public_key        TEXT               not null,
                        fingerprint       TEXT,
                        registered        INTEGER default 0 not null,
                        disabled          INTEGER default 0,
                        last_auth_time    INTEGER,
                        create_time       INTEGER
                    );
                `,
                postSql: [
                    `create unique index if not exists idx_agent_token on rsm_agent (token)`
                ]
            },
            {
                table: "rsm_agent_webdav",
                initSql: `
                    create table if not exists rsm_agent_webdav (
                        agent_id          INTEGER            not null constraint rsm_agent_webdav_pk primary key,
                        username          TEXT               not null,
                        password_enc      TEXT               not null
                    );
                `
            },
            {
                table: "rsm_setting",
                initSql: `
                    create table if not exists rsm_setting (
                        key               TEXT               not null constraint rsm_setting_pk primary key,
                        value             TEXT               not null
                    );
                `
            },
            {
                table: "rsm_metric_data",
                initSql: `
                    create table if not exists rsm_metric_data (
                        id integer not null constraint rsm_metric_data_pk primary key autoincrement,
                        agent_id     INTEGER not null,
                        granularity  TEXT not null,
                        ts           INTEGER not null,
                        cpu_json     TEXT,
                        mem_json     TEXT,
                        disk_json    TEXT,
                        net_json     TEXT,
                        docker_json  TEXT
                    );
                `,
                postSql: [
                    `create index if not exists idx_metric_agent_gran_ts on rsm_metric_data (agent_id, granularity, ts)`
                ]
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
                // 执行建表后的补充语句（如索引），幂等
                for (const sql of (toInit as any).postSql || []) {
                    await queryRunner.query(sql);
                }
            }
            // 初始化默认定时设置（幂等）
            await queryRunner.query(`insert or ignore into rsm_setting (key, value) values ('agentValidityMinutes', '20')`);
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
