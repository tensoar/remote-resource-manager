import {Logger, Module, OnModuleInit} from "@nestjs/common";
import {InjectDataSource, TypeOrmModule} from "@nestjs/typeorm";
import path from "path";
import config from "../config/config.js";
import {Agent} from "../entity/Agent.js";
import {DataSource} from "typeorm";
import {User} from "../entity/User.js";
import {MetricData} from "../entity/MetricData.js";
import {UserService} from "../service/UserService.js";
import {AgentService} from "../service/AgentService.js";
import {MonitorService} from "../service/MonitorService.js";

@Module({
    imports: [
        TypeOrmModule.forRoot({
            type: 'better-sqlite3',
            database: path.join(config.app.dataDir, 'rsm.db'),
            enableWAL: true,
            synchronize: false,
            entities: [
                User,
                Agent,
                MetricData
            ],
        }),
        TypeOrmModule.forFeature([
            User,
            Agent,
            MetricData
        ])
    ],
    providers: [
        UserService,
        AgentService,
        MonitorService,
    ],
    exports: [
        UserService,
        AgentService,
        MonitorService,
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
                        docker_enabled    INTEGER,
                        docker_endpoint   TEXT,
                        docker_connection_type TEXT,
                        create_time       INTEGER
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
            await queryRunner.commitTransaction();

            // 轻量列迁移：为已有 rsm_agent 表补充 docker 相关列
            await this.migrateAgentColumns(queryRunner);
            // 确保存在默认用户（id=1），供当前临时鉴权中间件使用
            await this.ensureDefaultUser(queryRunner);
        } catch (err) {
            await queryRunner.rollbackTransaction();
            this.logger.error(`database check error: ${err}`);
            throw err;
        } finally {
            this.logger.log(`database ok ...`);
            await queryRunner.release();
        }
    }

    /** 为已存在的 rsm_agent 表补充新增列（幂等） */
    private async migrateAgentColumns(queryRunner: any) {
        if (!await queryRunner.hasTable('rsm_agent')) return;
        const table = await queryRunner.getTable('rsm_agent');
        if (!table) return;
        const colNames = new Set(table.columns.map((c: any) => c.name));
        const additions: {name: string; sql: string}[] = [
            {name: 'docker_enabled', sql: `alter table rsm_agent add column docker_enabled INTEGER`},
            {name: 'docker_endpoint', sql: `alter table rsm_agent add column docker_endpoint TEXT`},
            {name: 'docker_connection_type', sql: `alter table rsm_agent add column docker_connection_type TEXT`},
        ];
        for (const add of additions) {
            if (!colNames.has(add.name)) {
                this.logger.log(`add column ${add.name} to rsm_agent ...`);
                await queryRunner.query(add.sql);
            }
        }
    }

    /** 确保默认用户存在（供当前临时鉴权中间件 req.userId=1 使用） */
    private async ensureDefaultUser(queryRunner: any) {
        if (!await queryRunner.hasTable('rsm_user')) return;
        const rows = await queryRunner.query(`select count(*) as c from rsm_user where id = 1`);
        if (rows[0]?.c === 0) {
            this.logger.log('create default user (id=1) ...');
            await queryRunner.query(
                `insert into rsm_user (id, username, password_hash, email, create_time) values (1, 'admin', 'admin', 'admin@local', ?)`,
                [Date.now()],
            );
        }
    }

}