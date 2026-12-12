import {Column, Entity, PrimaryColumn} from "typeorm";

@Entity({name: 'rsm_setting'})
export class Setting {
    @PrimaryColumn({type: 'text'})
    key: string = '';

    @Column({type: 'text'})
    value: string = '';
}
