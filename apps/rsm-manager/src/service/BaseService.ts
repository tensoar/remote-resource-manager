import {ObjectLiteral, Repository} from "typeorm";

export class BaseService<E extends ObjectLiteral> {
    constructor(private _rep: Repository<E>) {
    }

    getRep() {
        return this._rep;
    }
}