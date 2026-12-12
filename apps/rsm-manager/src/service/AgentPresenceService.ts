import {Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit} from "@nestjs/common";
import {In} from "typeorm";
import {Agent} from "../entity/Agent.js";
import {AgentService} from "./AgentService.js";
import {SettingService} from "./SettingService.js";

/** 巡检间隔：每分钟检查一次是否有超时未通讯的 agent */
const SWEEP_INTERVAL_MS = 60 * 1000;
/** 内存中的通讯时间落库间隔：每 5 分钟批量持久化一次 */
const FLUSH_INTERVAL_MS = 5 * 60 * 1000;
/** 落库时忽略 1 分钟内的变化，进一步减少写操作 */
const FLUSH_MIN_DELTA_MS = 60 * 1000;
/**
 * 踢出最小保护窗口：无论 agentValidityMinutes 配得多小，
 * 最近 60 秒（一个完整巡检周期）内有过通讯的 agent 一律不踢。
 * 避免「巡检周期 == 有效期」时因上报抖动形成 踢→重注册→再踢 的死循环。
 */
const KICK_GRACE_MS = SWEEP_INTERVAL_MS;
/** 启动保护窗口：进程启动后 60 秒内只同步缓存、不执行踢出，避免重启后误踢在线 agent */
const STARTUP_GRACE_MS = SWEEP_INTERVAL_MS;

interface AgentPresenceEntry {
    /** 最近一次通讯时间（内存） */
    lastSeen: number;
    /** 当前注册状态（内存） */
    registered: boolean;
    /** 最近一次写入数据库的通讯时间 */
    lastPersisted: number;
    /**
     * 本进程首次观察到该 agent 的时间。
     * manager 重启后内存缓存为空，lastSeen 只能取到数据库里最多 5 分钟前的
     * lastAuthTime（flush 间隔），直接据此判超时会把在线 agent 误踢。
     * 因此每个 agent 都要在本进程内被观察满一个保护窗口，才允许参与踢出判定。
     */
    firstSeenAt: number;
}

/**
 * agent 注册有效性维护。
 * 每次上报只刷新内存中的通讯时间，不再逐条写数据库；
 * 每分钟基于内存缓存判定超时，仅对失效 agent 批量更新数据库；
 * 内存通讯时间每 5 分钟批量落库一次，保证 manager 重启后可恢复。
 */
@Injectable()
export class AgentPresenceService implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger("AgentPresenceService");
    private timer?: ReturnType<typeof setInterval>;
    private flushTimer?: ReturnType<typeof setInterval>;
    /** 进程启动时间，用于启动保护窗口判定 */
    private readonly startedAt = Date.now();
    /** agentId -> 内存中的注册状态与通讯时间 */
    private readonly cache = new Map<number, AgentPresenceEntry>();

    constructor(
        @Inject(AgentService) private readonly agentService: AgentService,
        @Inject(SettingService) private readonly settingService: SettingService,
    ) {
    }

    onModuleInit() {
        // 启动后先同步缓存并巡检一次，之后每分钟巡检、每 5 分钟落库
        setTimeout(async () => {
            await this.sweep();
            this.timer = setInterval(() => this.sweep(), SWEEP_INTERVAL_MS);
            this.flushTimer = setInterval(() => this.flush(), FLUSH_INTERVAL_MS);
        }, 3000);
    }

    onModuleDestroy() {
        if (this.timer) clearInterval(this.timer);
        if (this.flushTimer) clearInterval(this.flushTimer);
    }

    /** agent 上报成功或注册成功时调用，只更新内存，不写数据库 */
    touch(agentId: number) {
        const now = Date.now();
        const entry = this.cache.get(agentId);
        if (entry) {
            entry.lastSeen = now;
            entry.registered = true;
            return;
        }
        this.cache.set(agentId, {lastSeen: now, registered: true, lastPersisted: 0, firstSeenAt: now});
    }

    /** 指纹校验失败等场景立即同步内存注册状态 */
    markUnregistered(agentId: number) {
        const entry = this.cache.get(agentId);
        if (entry) entry.registered = false;
    }

    /** 将超过有效期未通讯的 agent 标记为未注册（基于内存判定，仅失效时写库） */
    async sweep() {
        try {
            // 无论是否踢出都先同步缓存，保证内存与数据库状态一致
            await this.syncAgents();

            // 启动保护：刚启动的 60 秒内缓存可能还没收到任何上报，不做踢出判定
            const now = Date.now();
            const sinceStart = now - this.startedAt;
            if (sinceStart < STARTUP_GRACE_MS) {
                this.logger.log(
                    `skip kick during startup grace period (${Math.ceil((STARTUP_GRACE_MS - sinceStart) / 1000)}s left)`,
                );
                return;
            }

            const validityMinutes = await this.settingService.getAgentValidityMinutes();
            const validityMs = validityMinutes * 60 * 1000;
            // 最小保护窗口：最近 60 秒内有通讯的 agent 绝不踢出
            const graceMs = Math.max(validityMs, KICK_GRACE_MS);
            const cutoff = now - graceMs;
            const staleIds: number[] = [];
            // 观察期不足的 agent 暂不判定：重启后数据库里的 lastAuthTime 可能滞后最多 5 分钟，
            // 必须等本进程实际观察到它一个完整保护窗口，确认它真的没在上报
            let observing = 0;

            for (const [agentId, entry] of this.cache) {
                if (!entry.registered) continue;
                if (entry.lastSeen >= cutoff) continue;
                if (now - entry.firstSeenAt < graceMs) {
                    observing++;
                    continue;
                }
                entry.registered = false;
                staleIds.push(agentId);
            }

            if (observing > 0) {
                this.logger.log(`${observing} agent(s) still within observation window, kick deferred`);
            }

            if (staleIds.length > 0) {
                await this.agentService.getRep().update({id: In(staleIds)}, {registered: false});
                this.logger.log(
                    `${staleIds.length} agent(s) marked unregistered after ${Math.round(graceMs / 60000)} minutes of inactivity` +
                    (graceMs > validityMs ? ` (configured ${validityMinutes} min, raised to 1 min grace)` : ''),
                );
            }
        } catch (e: any) {
            this.logger.warn(`agent presence sweep failed: ${e?.message || e}`);
        }
    }

    /** 批量把内存中的通讯时间写入数据库，避免每次上报都操作数据库 */
    private async flush() {
        try {
            const pending: Array<{id: number; lastSeen: number}> = [];
            for (const [agentId, entry] of this.cache) {
                if (!entry.registered) continue;
                // 只有内存时间比已落库时间新超过 1 分钟才写入，避免重复写
                if (entry.lastSeen > entry.lastPersisted + FLUSH_MIN_DELTA_MS) {
                    pending.push({id: agentId, lastSeen: entry.lastSeen});
                }
            }
            for (const item of pending) {
                await this.agentService.getRep().update({id: item.id}, {lastAuthTime: item.lastSeen});
                const entry = this.cache.get(item.id);
                if (entry) entry.lastPersisted = item.lastSeen;
            }
            if (pending.length > 0) {
                this.logger.log(`persisted last seen time for ${pending.length} agent(s)`);
            }
        } catch (e: any) {
            this.logger.warn(`agent presence flush failed: ${e?.message || e}`);
        }
    }

    /**
     * 从数据库同步 agent 列表与注册状态。
     * 注意：数据库里的 lastAuthTime 最多滞后 5 分钟（flush 间隔），
     * 因此它只用于「内存里还没有记录」时的初值，绝不覆盖内存中更新的通讯时间。
     */
    private async syncAgents() {
        const agents = await this.agentService.getRep().find({
            select: {id: true, registered: true, lastAuthTime: true},
        });
        const now = Date.now();
        const existingIds = new Set<number>();
        for (const agent of agents) {
            if (!agent.id) continue;
            existingIds.add(agent.id);
            const dbLastSeen = Number(agent.lastAuthTime) || 0;
            const entry = this.cache.get(agent.id);
            if (!entry) {
                // 内存无记录：取数据库时间作初值，但 firstSeenAt 记为当前，
                // 保证它仍需在本进程内被观察满一个保护窗口才会参与踢出判定
                this.cache.set(agent.id, {
                    lastSeen: dbLastSeen,
                    registered: agent.registered,
                    lastPersisted: dbLastSeen,
                    firstSeenAt: now,
                });
                continue;
            }
            // 注册状态以数据库为准（管理端主动踢出、指纹校验失败都会写库）
            entry.registered = agent.registered;
            // 通讯时间只在数据库更新时采纳，滞后的旧值不回退内存
            if (dbLastSeen > entry.lastSeen) {
                entry.lastSeen = dbLastSeen;
                entry.lastPersisted = dbLastSeen;
            }
        }
        for (const agentId of [...this.cache.keys()]) {
            if (!existingIds.has(agentId)) this.cache.delete(agentId);
        }
    }
}
