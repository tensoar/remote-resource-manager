import {Injectable} from "@nestjs/common";
import {InjectRepository} from "@nestjs/typeorm";
import {Repository} from "typeorm";
import {Setting} from "../entity/Setting.js";
import {BaseService} from "./BaseService.js";

export interface IManagerSettings {
    /** agent 注册有效期（分钟），超过该时间未与 manager 通讯则标记为未注册 */
    agentValidityMinutes: number;
}

const AGENT_VALIDITY_KEY = 'agentValidityMinutes';
const DEFAULT_AGENT_VALIDITY_MINUTES = 20;
const MIN_VALIDITY_MINUTES = 1;
const MAX_VALIDITY_MINUTES = 24 * 60;

@Injectable()
export class SettingService extends BaseService<Setting> {
    constructor(@InjectRepository(Setting) private readonly settingRepository: Repository<Setting>) {
        super(settingRepository);
    }

    async getAgentValidityMinutes(): Promise<number> {
        const row = await this.settingRepository.findOne({where: {key: AGENT_VALIDITY_KEY}});
        const value = Number(row?.value);
        if (!Number.isFinite(value) || value < MIN_VALIDITY_MINUTES) {
            return DEFAULT_AGENT_VALIDITY_MINUTES;
        }
        return Math.min(Math.floor(value), MAX_VALIDITY_MINUTES);
    }

    async setAgentValidityMinutes(minutes: number): Promise<void> {
        const value = Math.min(Math.max(Math.floor(minutes), MIN_VALIDITY_MINUTES), MAX_VALIDITY_MINUTES);
        await this.settingRepository.save({key: AGENT_VALIDITY_KEY, value: String(value)});
    }

    async getSettings(): Promise<IManagerSettings> {
        return {
            agentValidityMinutes: await this.getAgentValidityMinutes(),
        };
    }
}
