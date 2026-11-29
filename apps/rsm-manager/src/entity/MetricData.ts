import {Column, Entity, Index, PrimaryGeneratedColumn} from "typeorm";

/**
 * 监控历史数据点。
 * 秒级原始采样与分钟级聚合共用此表，通过 granularity 字段区分。
 * 采用宽表设计：一次采样一条记录，各指标以 JSON 列存储，
 * 避免为每个指标/每条曲线建表导致写入放大。
 */
@Entity({name: 'rsm_metric_data'})
@Index(['agentId', 'granularity', 'ts'])
export class MetricData {
    @PrimaryGeneratedColumn({type: 'integer'})
    id?: number;

    @Column({type: 'integer', name: 'agent_id'})
    agentId: number = 0;

    /** 采样粒度：second | minute */
    @Column({type: 'text'})
    granularity: string = 'second';

    /** 采样时间戳（毫秒） */
    @Column({type: 'bigint'})
    ts: number = 0;

    /** CPU 指标（JSON） */
    @Column({type: 'text', name: 'cpu_json', nullable: true})
    cpuJson: string | null = null;

    /** 内存指标（JSON） */
    @Column({type: 'text', name: 'mem_json', nullable: true})
    memJson: string | null = null;

    /** 磁盘指标（JSON） */
    @Column({type: 'text', name: 'disk_json', nullable: true})
    diskJson: string | null = null;

    /** 网络指标（JSON，含多网卡） */
    @Column({type: 'text', name: 'net_json', nullable: true})
    netJson: string | null = null;

    /** Docker 指标（JSON，可选） */
    @Column({type: 'text', name: 'docker_json', nullable: true})
    dockerJson: string | null = null;
}
