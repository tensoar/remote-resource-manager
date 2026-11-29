import {Column, Entity, PrimaryGeneratedColumn} from "typeorm";
import { IAgent } from "@rsm/shared-all"

@Entity({name: 'rsm_agent'})
export class Agent implements IAgent{
    @PrimaryGeneratedColumn({type: 'integer'})
    id?: number;

    @Column({type: 'integer', name: "user_id"})
    userId: number = 0;

    @Column({type: 'text'})
    name: string = "";

    @Column({type: 'text'})
    ip: string = "";

    @Column({type: 'integer'})
    port: number = 0;

    @Column({type: 'text', name: 'security_key_hash'})
    securityKeyHash: string = "";

    @Column({type: 'text', name: 'public_key'})
    publicKey: string = "";

    @Column({type: 'boolean'})
    disabled: boolean = false;

    @Column({type: 'boolean', name: 'docker_enabled', nullable: true})
    dockerEnabled?: boolean = false;

    @Column({type: 'text', name: 'docker_endpoint', nullable: true})
    dockerEndpoint?: string = '';

    @Column({type: 'text', name: 'docker_connection_type', nullable: true})
    dockerConnectionType?: 'socket' | 'http' = 'socket';

    @Column({type: 'bigint', name: 'create_time'})
    createTime: number = Date.now();

    getAgentHost() {
        return `http://${this.ip}:${this.port}`
    }
}