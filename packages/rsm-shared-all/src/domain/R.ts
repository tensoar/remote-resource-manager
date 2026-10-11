
export enum ResponseCode {
    OK = 1000,
    FAILED = 1001,
    UNAUTHORIZED = 1401,
    FORBIDDEN = 1403,
    NOT_FOUND = 1404,
    INTERNAL_SERVER_ERROR = 1501,
}

export class R<T> {
    readonly code: ResponseCode;
    readonly data: T;
    readonly msg: string;
    constructor(code: ResponseCode, data: T, msg: string) {
        this.code = code;
        this.data = data;
        this.msg = msg;
    }

    isOk() {
        return this.code === ResponseCode.OK;
    }

    rawParse(r: any) {
        if (!r || typeof r !== 'object') {
            throw new Error("Unexpected response object");
        }
        return new R(r.code || ResponseCode.FAILED, r.data, r.msg)
    }

    static ok<T>(data: T) {
        return new R(ResponseCode.OK, data, "");
    }

    static fail(msg: string) {
        return new R(ResponseCode.FAILED, null, msg);
    }

    static error(code: ResponseCode, msg: string) {
        return new R(code, null, msg);
    }
}