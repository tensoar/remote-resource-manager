
export interface IAgent {
    id?: number;
    userId: number;
    name: string;
    ip: string;
    port: number;
    securityKeyHash: string;
    publicKey: string;
    disabled: boolean;
    createTime: number;
}

export interface IUser {
    id?: number;
    username: string;
    passwordHash: string;
    email: string;
    createTime: number;
}
