import { AxiosWrapper } from "./AxiosWrapper";
import {IAgent} from "@rsm/shared-all";

export  class RestHub {
    private static readonly instance = AxiosWrapper.createInstance({
        timeout: 3000,
    });

    static getBaseURL() {
        return "http://localhost:16000";
    }

    static async getAgents() {
        return this.instance.get<null, IAgent>("/api/manager/getAgents", null, {baseURL: RestHub.getBaseURL()})
    }

    static async getAgentHardwareGeneralInfo(agentId: number) {
        console.log()
        return this.instance.get<null, any>("/agent/api/getHardwareGeneralInfo", null, {
            headers: {
                'rsm-agent-id': agentId
            },
            baseURL: RestHub.getBaseURL()
        });
    }
}