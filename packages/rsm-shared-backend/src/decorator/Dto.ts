import {createParamDecorator, ExecutionContext} from "@nestjs/common";
import _ from "lodash";

export const Dto = createParamDecorator(
    (key: string, context: ExecutionContext) => {
        const req = context.switchToHttp().getRequest();
        const params: {[key: string]: any} = _.assignIn({}, req.body || {}, req.query || {}, req.params || {}, req.files || {}, req.fields || {});
        return key ? params[key]: params;
    }
);