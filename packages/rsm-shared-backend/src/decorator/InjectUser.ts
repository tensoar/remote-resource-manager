import {createParamDecorator, ExecutionContext} from "@nestjs/common";
import _ from "lodash";
import { IUser } from "@rsm/shared-all";
import {AuthedRequest} from "../types/index.js";

export const InjectUser = createParamDecorator((key: keyof IUser, context: ExecutionContext) => {
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    if (_.isNil(req.curUser)) {
        return null;
    }
    return key ? req.curUser[key]: req.curUser;
});