import {Injectable} from "@nestjs/common";
import {InjectRepository} from "@nestjs/typeorm";
import {Agent} from "../entity/Agent.js";
import {Repository} from "typeorm";
import {BaseService} from "./BaseService.js";

@Injectable()
export class AgentService extends BaseService<Agent> {

    constructor(@InjectRepository(Agent) private readonly agentRepository: Repository<Agent>) {
        super(agentRepository);
    }

    /** 新增 agent */
    async createAgent(data: Partial<Agent>): Promise<Agent> {
        const agent = new Agent();
        agent.userId = data.userId ?? 0;
        agent.name = data.name ?? '';
        agent.ip = data.ip ?? '';
        agent.port = data.port ?? 16700;
        agent.securityKeyHash = data.securityKeyHash ?? '';
        agent.publicKey = data.publicKey ?? '';
        agent.disabled = data.disabled ?? false;
        agent.dockerEnabled = data.dockerEnabled ?? false;
        agent.dockerEndpoint = data.dockerEndpoint ?? '';
        agent.dockerConnectionType = data.dockerConnectionType ?? 'socket';
        agent.createTime = Date.now();
        return this.agentRepository.save(agent);
    }

    /** 更新 agent */
    async updateAgent(id: number, data: Partial<Agent>): Promise<Agent | null> {
        const agent = await this.agentRepository.findOne({where: {id}});
        if (!agent) return null;
        if (data.name !== undefined) agent.name = data.name;
        if (data.ip !== undefined) agent.ip = data.ip;
        if (data.port !== undefined) agent.port = data.port;
        if (data.disabled !== undefined) agent.disabled = data.disabled;
        if (data.dockerEnabled !== undefined) agent.dockerEnabled = data.dockerEnabled;
        if (data.dockerEndpoint !== undefined) agent.dockerEndpoint = data.dockerEndpoint;
        if (data.dockerConnectionType !== undefined) agent.dockerConnectionType = data.dockerConnectionType;
        return this.agentRepository.save(agent);
    }

    /** 删除 agent */
    async deleteAgent(id: number): Promise<boolean> {
        const res = await this.agentRepository.delete({id});
        return (res.affected ?? 0) > 0;
    }
}