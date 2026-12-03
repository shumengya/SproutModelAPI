import type { RouteState } from '@/api/group';

// latestRouteDeadline 返回一组路由状态里最晚的冷却或亲和截止时间，供倒计时决定何时停表。
export function latestRouteDeadline(runtime: RouteState[]) {
    let deadline = 0;
    for (const state of runtime) {
        deadline = Math.max(deadline, state.affinity_until);
        for (const cooldown of Object.values(state.cooldowns)) {
            deadline = Math.max(deadline, cooldown.until);
        }
    }
    return deadline;
}

// channelRouteStatus 汇总一个渠道在分组各模型路由中的状态：最晚冷却截止、承载中时的亲和截止，以及是否正在承载请求。
// 一个渠道可能在某些模型上冷却而在另一些模型上承载请求，卡片只有一格位置，按冷却优先展示。
export function channelRouteStatus(runtime: RouteState[], channelId: number) {
    let cooldownUntil = 0;
    let affinityUntil = 0;
    let active = false;
    for (const state of runtime) {
        for (const cooldown of Object.values(state.cooldowns)) {
            if (cooldown.channel_id === channelId) cooldownUntil = Math.max(cooldownUntil, cooldown.until);
        }
        if (state.current_channel_id === channelId) {
            active = true;
            affinityUntil = Math.max(affinityUntil, state.affinity_until);
        }
    }
    return { cooldownUntil, affinityUntil, active };
}
