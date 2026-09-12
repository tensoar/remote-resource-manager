import {Injectable} from "@nestjs/common";
import {InjectRepository} from "@nestjs/typeorm";
import {Agent} from "../entity/Agent.js";
import {Repository} from "typeorm";
import {BaseService} from "./BaseService.js";

@Injectable()
export class AgentService extends BaseService<Agent>{

    constructor(@InjectRepository(Agent) private readonly agentRepository: Repository<Agent>) {
        super(agentRepository);
    }
}