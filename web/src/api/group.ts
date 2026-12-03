import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { apiRequest } from './client';
import { queryClient } from './client';
import { groupListQueryOptions } from './queries';

// GroupRelayConfig 保存分组 Relay 配置。
export interface GroupRelayConfig {
    member_max_attempts: number;
    member_retry_interval_seconds: number;
    member_non_stream_response_timeout_seconds: number;
    member_stream_first_event_timeout_seconds: number;
    member_cooldown_seconds: number;
    member_affinity_seconds: number;
}

// GroupItem 是分组内的一个渠道；名称、启停、协议与模型数由后端补齐。
export interface GroupItem {
    id: number;
    group_id: number;
    channel_id: number;
    priority: number;
    channel_name: string;
    enabled: boolean; // 渠道是否启用；禁用的渠道仍列出以便移除，但不参与转发。
    protocols: number; // 渠道全部授权的 Protocol 位掩码并集。
    model_count: number; // 本分组从该渠道放进来的模型数。
    models: string[]; // 只放进这些对外模型；空数组表示整个渠道，含之后新加的模型。
}

// RouteCooldown 是一个候选授权的冷却记录。
export interface RouteCooldown {
    channel_id: number;
    until: number; // 冷却截止 Unix 毫秒时间。
}

// RouteState 是分组内一个模型的实时路由状态。
export interface RouteState {
    group_id: number;
    model: string;
    current_grant_id: number;
    current_channel_id: number;
    probe_grant_id: number;
    affinity_until: number;
    cooldowns: Record<number, RouteCooldown>; // 键为授权 ID。
}

// Group 是中转站分组：一组按优先级排列的渠道，API Key 绑定到分组。
export interface Group {
    id: number;
    name: string;
    description: string;
    relay_config: GroupRelayConfig;
    items: GroupItem[]; // 按优先级排列，恒为数组。
    models: string[]; // 分组当前可转发的模型名。
    runtime: RouteState[]; // 已建立路由的各模型状态。
}

// GroupRouteCandidate 是一次转发在分组内的一个候选目标：某渠道下请求模型与一份凭据的授权。
export interface GroupRouteCandidate {
    grant_id: number;
    channel_id: number;
    channel_name: string;
    key_name: string;
    protocols: number;
    available: boolean;
}

// GroupRoute 是分组内一个模型的选路视图，供日志详情展示。
export interface GroupRoute {
    candidates: GroupRouteCandidate[];
    runtime: RouteState;
}

// GroupItemInput 是提交的分组渠道；提交顺序即优先级顺序。
export interface GroupItemInput {
    channel_id: number;
    models: string[]; // 空数组表示整个渠道。
}

// GroupCreateRequest 是创建分组的请求。
export interface GroupCreateRequest {
    name: string;
    description: string;
    relay_config: GroupRelayConfig;
    items: GroupItemInput[];
}

// GroupUpdateRequest 只提交发生变化的字段；items 为整体替换。
export interface GroupUpdateRequest {
    name?: string;
    description?: string;
    relay_config?: GroupRelayConfig;
    items?: GroupItemInput[];
}

// DEFAULT_GROUP_NAME 是未指定分组的 API Key 所归属的分组，后端禁止删除或改名。
export const DEFAULT_GROUP_NAME = 'default';

// writeGroupCache 把一份分组写回列表缓存，已存在则替换，不存在则插入。
function writeGroupCache(group: Group) {
    queryClient.setQueryData(groupListQueryOptions.queryKey, (current: Group[] | undefined) => {
        if (!current) return current;
        const next = current.filter((item) => item.id !== group.id);
        next.push(group);
        // 与后端 op.GroupList 的定序保持一致：API Key 表单的分组选择器依赖列表自带的名称顺序。
        next.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
        return next;
    });
}

// removeGroupCache 从列表缓存移除一个分组。
function removeGroupCache(id: number) {
    queryClient.setQueryData(groupListQueryOptions.queryKey, (current: Group[] | undefined) =>
        current?.filter((item) => item.id !== id)
    );
}

// mergeRouteState 用一条路由增量替换分组 runtime 中同一模型的状态。
function mergeRouteState(runtime: RouteState[], update: RouteState) {
    const next = runtime.filter((state) => state.model !== update.model);
    next.push(update);
    return next;
}

// useGroupList 获取全部分组，并由明确需要实时状态的页面控制是否订阅事件流。
export function useGroupList(enabled = true, eventsEnabled = false) {
    const query = useQuery({ ...groupListQueryOptions, enabled });

    useGroupEventStream(enabled && eventsEnabled);

    return query;
}

// useGroupRoute 获取分组内一个模型的候选与路由状态，供日志详情使用；实时状态按需订阅。
export function useGroupRoute(groupId: number | undefined, model: string, enabled = true) {
    const query = useQuery({
        queryKey: ['groups', 'route', groupId, model],
        queryFn: () => apiRequest<GroupRoute>(`/api/v1/group/route/${groupId}?model=${encodeURIComponent(model)}`),
        enabled: enabled && groupId !== undefined && groupId !== 0 && model !== '',
    });

    useGroupEventStream(enabled);

    return query;
}

// groupEventSource 是全应用共享的一条分组事件连接，由订阅方引用计数维持。
let groupEventSource: EventSource | null = null;
let groupEventRefCount = 0; // 当前订阅该连接的组件数量，归零时关闭连接。

// useGroupEventStream 订阅分组的变更事件与路由增量，并写回列表与选路视图缓存。
function useGroupEventStream(enabled: boolean) {
    useEffect(() => {
        if (!enabled) return;

        groupEventRefCount++;
        if (!groupEventSource) {
            const source = new EventSource('./api/v1/group/events', { withCredentials: true });
            groupEventSource = source;
            source.addEventListener('changed', (event) => {
                writeGroupCache(JSON.parse((event as MessageEvent<string>).data) as Group);
                // 渠道集合变化会改变候选，选路视图重新拉取。
                queryClient.invalidateQueries({ queryKey: ['groups', 'route'] });
            });
            source.addEventListener('deleted', (event) => {
                removeGroupCache(Number((event as MessageEvent<string>).data));
            });
            source.addEventListener('runtime', (event) => {
                const update = JSON.parse((event as MessageEvent<string>).data) as RouteState;
                queryClient.setQueryData(groupListQueryOptions.queryKey, (current: Group[] | undefined) =>
                    current?.map((group) => group.id === update.group_id ? { ...group, runtime: mergeRouteState(group.runtime, update) } : group)
                );
                queryClient.setQueryData(['groups', 'route', update.group_id, update.model], (current: GroupRoute | undefined) =>
                    current && { ...current, runtime: update }
                );
            });
            // 后端不留事件历史，连接断开期间的变更无从补发，故每次连上都重新拉取一次对齐。
            // 拉取放在 onopen 而非 onerror: EventSource 自行重连，onerror 在每次失败时都会触发。
            source.onopen = () => {
                queryClient.invalidateQueries({ queryKey: groupListQueryOptions.queryKey });
                queryClient.invalidateQueries({ queryKey: ['groups', 'route'] });
            };
        }

        return () => {
            groupEventRefCount--;
            if (groupEventRefCount > 0) return;
            groupEventSource?.close();
            groupEventSource = null;
        };
    }, [enabled]);
}

// useCreateGroup 创建分组。
export function useCreateGroup() {
    return useMutation({
        mutationFn: (data: GroupCreateRequest) =>
            apiRequest<Group>('/api/v1/group/create', { method: 'POST', body: data }),
        onSuccess: writeGroupCache,
    });
}

// useUpdateGroup 更新分组配置或渠道集合，响应即变更后的完整分组。
export function useUpdateGroup() {
    return useMutation({
        mutationFn: ({ id, ...data }: GroupUpdateRequest & { id: number }) =>
            apiRequest<Group>(`/api/v1/group/update/${id}`, { method: 'POST', body: data }),
        onSuccess: writeGroupCache,
    });
}

// useDeleteGroup 删除分组。
export function useDeleteGroup() {
    return useMutation({
        mutationFn: (id: number) =>
            apiRequest<null>(`/api/v1/group/delete/${id}`, { method: 'DELETE' }),
        onSuccess: (_, id) => removeGroupCache(id),
    });
}
