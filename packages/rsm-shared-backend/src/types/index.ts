import { Request } from "express";
import { IUser } from "@rsm/shared-all";

export type AuthedRequest = Request & {
    userId: number;
    agentHost?: string;
    curUser?: IUser
};