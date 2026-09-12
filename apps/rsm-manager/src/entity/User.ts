import { IUser } from "@rsm/shared-all";
import {Column, Entity, PrimaryGeneratedColumn} from "typeorm";

@Entity({name: 'rsm_user'})
export class User implements IUser {
    @PrimaryGeneratedColumn({type: 'integer'})
    id?: number;

    @Column({type: 'text'})
    username: string = "";

    @Column({type: 'text', name: 'password_hash'})
    passwordHash: string = "";

    @Column({type: 'text'})
    email: string = "";

    @Column({type: 'bigint', name: 'create_time'})
    createTime: number = Date.now();

}