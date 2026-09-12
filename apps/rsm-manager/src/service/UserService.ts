import {BaseService} from "./BaseService.js";
import {User} from "../entity/User.js";
import {Injectable} from "@nestjs/common";
import {Repository} from "typeorm";
import {InjectRepository} from "@nestjs/typeorm";

@Injectable()
export class UserService extends BaseService<User> {
    constructor(@InjectRepository(User) private rep: Repository<User>) {
        super(rep);
    }
}