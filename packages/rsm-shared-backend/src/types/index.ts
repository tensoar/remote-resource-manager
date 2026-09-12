import { Request } from "express";

export type AuthedRequest = Request & {
    userId: number;
    agentHost?: string;
};