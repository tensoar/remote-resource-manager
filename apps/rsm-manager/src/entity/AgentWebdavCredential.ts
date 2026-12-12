import {Column, Entity, PrimaryColumn} from "typeorm";

/** agent WebDAV 访问凭据（密码为 AES-256 加密后的密文） */
@Entity({name: 'rsm_agent_webdav'})
export class AgentWebdavCredential {
    @PrimaryColumn({type: 'integer', name: 'agent_id'})
    agentId: number = 0;

    @Column({type: 'text'})
    username: string = "";

    @Column({type: 'text', name: 'password_enc'})
    passwordEnc: string = "";
}
