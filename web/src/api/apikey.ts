import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from './client';
import { apiKeyDashboardStatsQueryOptions, apiKeyListQueryOptions } from './queries';
import { useAuthStore } from './user';
import { formatStatsMetrics, StatsAPIKey, StatsAPIKeyFormatted, type StatsMetrics, type StatsMetricsFormatted } from './stats';

/**
 * API Key 数据
 */
export interface APIKey {
    id: number;
    name: string;
    api_key: string;
    enabled: boolean;
    expire_at?: number; // Unix 时间戳（秒），不传表示永不过期
    max_cost?: number; // 累计费用上限 (美元), 不传表示无限制
    five_hour_max_cost?: number; // 5 小时窗口费用上限 (美元), 窗口从窗口外的第一个请求起算, 不传表示无限制
    daily_max_cost?: number; // 每日费用上限 (美元), 周期从首次请求起每 24 小时滚动, 不传表示无限制
    weekly_max_cost?: number; // 每周费用上限 (美元), 周期从首次请求起每 7 天滚动, 不传表示无限制
    monthly_max_cost?: number; // 每月费用上限 (美元), 周期从首次请求起按月滚动, 不传表示无限制
    max_concurrency?: number; // 同时进行中的请求数上限, 不传表示无限制
    rpm_limit?: number; // 最近 60 秒内的请求数上限, 不传表示无限制
    group_id: number; // 所属分组 ID，0 表示归属 default 分组
    supported_models: string[]; // 在所属分组内进一步限定的模型名称，空数组表示不限制
}

/**
 * API Key Stats 响应（包含 stats 和 info）
 */
export interface APIKeyStatsResponse {
    stats: StatsAPIKey;
    info: APIKey;
}

interface APIKeyStatsResponseFormatted {
    stats: StatsAPIKeyFormatted;
    info: APIKey;
}

/**
 * API Key 登录 Hook（仅校验 key 是否有效）
 */
export function useAPIKeyLogin() {
    const { setAPIKeyAuth, logout } = useAuthStore();

    return useMutation({
        mutationFn: async (apiKey: string) => {
            setAPIKeyAuth(apiKey);
            await apiRequest<null>('/api/v1/apikey/login', { dispatchUnauthorized: false });
            return apiKey;
        },
        onError: () => {
            logout();
        },
    });
}

/**
 * 获取当前 API Key 的详细统计数据 Hook（仅 API Key 登录用户使用）
 */
export function useAPIKeyDashboardStats() {
    const { isAPIKeyAuth, isAuthenticated } = useAuthStore();

    return useQuery({
        ...apiKeyDashboardStatsQueryOptions,
        select: (data): APIKeyStatsResponseFormatted => ({
            stats: { ...formatStatsMetrics(data.stats), api_key_id: data.stats.api_key_id },
            info: data.info,
        }),
        enabled: isAPIKeyAuth && isAuthenticated,
        refetchInterval: 30000,
    });
}

// APIKeyQuota 是各费用周期此刻的已用金额与重置时间 (Unix 秒); 周期尚未开始时重置时间为 0。
// total_cost 是累计额度已用的金额: 上次"全部清零"之后的累计花费, 可能小于累计统计里的总费用。
export interface APIKeyQuota {
    five_hour_cost: number;
    five_hour_reset_at: number;
    day_cost: number;
    day_reset_at: number;
    week_cost: number;
    week_reset_at: number;
    month_cost: number;
    total_cost: number;
    month_reset_at: number;
}

// APIKeyUsage 是密钥页上单个 API Key 的用量: 累计, 今天, 各周期额度, 以及此刻的并发与最近 60 秒请求数。
export interface APIKeyUsage extends APIKeyQuota {
    api_key_id: number;
    stats: StatsAPIKey & { last_used_at: number };
    today: StatsMetrics;
    inflight: number;
    rpm: number;
}

export interface APIKeyUsageFormatted {
    api_key_id: number;
    last_used_at: number; // Unix 秒, 0 表示从未使用。
    total: StatsMetricsFormatted;
    today: StatsMetricsFormatted;
    inflight: number;
    rpm: number;
    quota: APIKeyQuota;
}

// APIKeyDaily 是单个 API Key 某一天的统计, date 为 YYYYMMDD; 没有请求的日子后端不返回。
export type APIKeyDaily = StatsMetrics & { api_key_id: number; date: string };

// useAPIKeyUsage 获取全部 API Key 的用量, 并发与 RPM 是瞬时值, 故刷新得勤。
export function useAPIKeyUsage() {
    return useQuery({
        queryKey: ['apikey', 'usage'],
        queryFn: () => apiRequest<APIKeyUsage[]>('/api/v1/apikey/usage'),
        select: (data) => new Map(data.map((item): [number, APIKeyUsageFormatted] => [item.api_key_id, {
            api_key_id: item.api_key_id,
            last_used_at: item.stats.last_used_at,
            total: formatStatsMetrics(item.stats),
            today: formatStatsMetrics(item.today),
            inflight: item.inflight,
            rpm: item.rpm,
            quota: item,
        }])),
        refetchInterval: 5000,
        refetchOnMount: 'always',
    });
}

// useAPIKeyDaily 获取全部 API Key 近 30 天的每日统计, 按 API Key 分组。
export function useAPIKeyDaily() {
    return useQuery({
        queryKey: ['apikey', 'daily'],
        queryFn: () => apiRequest<APIKeyDaily[]>('/api/v1/apikey/daily'),
        select: (data) => {
            const byKey = new Map<number, APIKeyDaily[]>();
            for (const item of data) byKey.set(item.api_key_id, [...(byKey.get(item.api_key_id) ?? []), item]);
            return byKey;
        },
        refetchInterval: 60000,
        refetchOnMount: 'always',
    });
}

/**
 * 创建 API Key 请求
 */
type CreateAPIKeyRequest = Omit<APIKey, 'id'> & { enabled?: boolean };

/**
 * 更新 API Key 请求
 */
type UpdateAPIKeyRequest = Pick<APIKey, 'id'> & CreateAPIKeyRequest;

/**
 * 获取 API Key 列表 Hook
 * 
 * @example
 * const { data: apiKeys, isLoading, error } = useAPIKeyList();
 * 
 * if (isLoading) return <Loading />;
 * if (error) return <Error message={error.message} />;
 * 
 * apiKeys?.forEach(key => console.log(key.name));
 */
export function useAPIKeyList() {
    return useQuery({
        ...apiKeyListQueryOptions,
        refetchInterval: 30000,
    });
}

/**
 * 创建 API Key Hook
 * 
 * @example
 * const createAPIKey = useCreateAPIKey();
 * 
 * createAPIKey.mutate({
 *   name: 'My API Key',
 * });
 */
export function useCreateAPIKey() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (data: CreateAPIKeyRequest) =>
            apiRequest<APIKey>('/api/v1/apikey/create', { method: 'POST', body: data }),
        onSuccess: () => queryClient.invalidateQueries({ queryKey: apiKeyListQueryOptions.queryKey }),
    });
}

/**
 * 更新 API Key Hook
 * 
 * @example
 * const updateAPIKey = useUpdateAPIKey();
 * 
 * updateAPIKey.mutate({
 *   id: 1,
 *   name: 'Updated API Key',
 *   enabled: false,
 * });
 */
export function useUpdateAPIKey() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (data: UpdateAPIKeyRequest) =>
            apiRequest<APIKey>('/api/v1/apikey/update', { method: 'POST', body: data }),
        onSuccess: () => queryClient.invalidateQueries({ queryKey: apiKeyListQueryOptions.queryKey }),
    });
}

/**
 * 删除 API Key Hook
 * 
 * @example
 * const deleteAPIKey = useDeleteAPIKey();
 * 
 * deleteAPIKey.mutate(1); // 删除 ID 为 1 的 API Key
 */
// QuotaScope 是额度清零的档位, 大档位连同更小的档位一起清零; all 还包括累计额度。
export type QuotaScope = 'five_hour' | 'daily' | 'weekly' | 'monthly' | 'all';

// useResetAPIKeyQuota 清零 API Key 指定档位的额度, 被清零的周期从下一个请求起重新计时。
export function useResetAPIKeyQuota() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (data: { id: number; scope: QuotaScope }) =>
            apiRequest<APIKeyQuota>('/api/v1/apikey/reset-quota', { method: 'POST', body: data }),
        onSuccess: () => queryClient.invalidateQueries({ queryKey: ['apikey', 'usage'] }),
    });
}

// useRegenerateAPIKey 给 API Key 换一个新的密钥值, 旧值立即失效。
export function useRegenerateAPIKey() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (id: number) =>
            apiRequest<APIKey>('/api/v1/apikey/regenerate', { method: 'POST', body: { id } }),
        onSuccess: () => queryClient.invalidateQueries({ queryKey: apiKeyListQueryOptions.queryKey }),
    });
}

export function useDeleteAPIKey() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (id: number) =>
            apiRequest<null>(`/api/v1/apikey/delete/${id}`, { method: 'DELETE' }),
        onSuccess: () => queryClient.invalidateQueries({ queryKey: apiKeyListQueryOptions.queryKey }),
    });
}
