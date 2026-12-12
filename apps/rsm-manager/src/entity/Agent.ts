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

    /** agent 认证令牌（uuid v4） */
    @Column({type: 'text'})
    token: string = "";

    /** RSA 私钥（PEM），仅保存在 manager，绝不下发 */
    @Column({type: 'text', name: 'private_key'})
    privateKey: string = "";

    /** RSA 公钥（PEM），配置到 agent */
    @Column({type: 'text', name: 'public_key'})
    publicKey: string = "";

    /** 首次注册时写入的机器指纹；不一致时注册被拒绝 */
    @Column({type: 'text', nullable: true})
    fingerprint?: string | null = null;

    /** 是否已完成注册（指纹校验通过） */
    @Column({type: 'boolean'})
    registered: boolean = false;

    @Column({type: 'boolean'})
    disabled: boolean = false;

    /** 最近一次认证成功时间 */
    @Column({type: 'bigint', name: 'last_auth_time', nullable: true})
    lastAuthTime?: number | null = null;

    /** WebDAV 用户名（非数据库列，查询列表时附加） */
    webdavUsername?: string;

    @Column({type: 'bigint', name: 'create_time'})
    createTime: number = Date.now();

    getAgentHost() {
        return `http://${this.ip}:${this.port}`
    }
}
