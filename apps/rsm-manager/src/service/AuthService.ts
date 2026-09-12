import {Inject, Injectable} from "@nestjs/common";
import {UserService} from "./UserService.js";

@Injectable()
export class AuthService {
    constructor(@Inject(UserService) private readonly userService: UserService) {
    }


}