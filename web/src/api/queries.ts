import { queryOptions } from '@tanstack/react-query';
import type { APIKey, APIKeyStatsResponse } from './apikey';
import type { ChannelDaily, ChannelStats } from './channel';
import type { Group } from './group';
import type { LLMInfo } from './model';
import type { ModelRequestCount, StatsDailyResponse, StatsHour, StatsRange, StatsSystem, StatsTotal } from './stats';
import { apiRequest } from './client';

// apiKeyDashboardStatsQueryOptions 供页面查询和启动预取共享 API Key 统计定义。
export const apiKeyDashboardStatsQueryOptions = queryOptions({
    queryKey: ['apikey', 'dashboard', 'stats'],
    queryFn: () => apiRequest<APIKeyStatsResponse>('/api/v1/apikey/stats'),
});

// apiKeyListQueryOptions 供页面查询和启动预取共享 API Key 列表定义。
export const apiKeyListQueryOptions = queryOptions({
    queryKey: ['apikeys', 'list'],
    queryFn: () => apiRequest<APIKey[]>('/api/v1/apikey/list'),
});

// channelStatsQueryOptions 供页面查询和启动预取共享渠道统计定义。
// 渠道页与首页榜单共用这一条: 统计自带渠道名称, 启停与模型个数, 两处都无需再拉渠道配置。
export const channelStatsQueryOptions = queryOptions({
    queryKey: ['channels', 'stats'],
    queryFn: () => apiRequest<ChannelStats[]>('/api/v1/channel/stats'),
});

// groupListQueryOptions 供页面查询和启动预取共享分组列表定义。
export const groupListQueryOptions = queryOptions({
    queryKey: ['groups', 'list'],
    queryFn: () => apiRequest<Group[]>('/api/v1/group/list'),
});

// modelListQueryOptions 供页面查询和启动预取共享模型列表定义。
export const modelListQueryOptions = queryOptions({
    queryKey: ['models', 'list'],
    queryFn: () => apiRequest<LLMInfo[]>('/api/v1/model/list'),
});

// statsDailyQueryOptions 供页面查询和启动预取共享每日统计定义。
export const statsDailyQueryOptions = queryOptions({
    queryKey: ['stats', 'daily'],
    queryFn: () => apiRequest<StatsDailyResponse>('/api/v1/stats/daily'),
});

// statsHoursQueryOptions 供页面查询和启动预取共享按区间的小时统计定义。
export const statsHoursQueryOptions = (range: StatsRange) => queryOptions({
    queryKey: ['stats', 'hours', range],
    queryFn: () => apiRequest<StatsHour[]>(`/api/v1/stats/hours?range=${range}`),
});

// statsModelsQueryOptions 供首页模型占比图取区间内各模型的请求数。
export const statsModelsQueryOptions = (range: StatsRange) => queryOptions({
    queryKey: ['stats', 'models', range],
    queryFn: () => apiRequest<ModelRequestCount[]>(`/api/v1/stats/models?range=${range}`),
});

// statsSystemQueryOptions 取后端进程的 CPU, 内存与协程数。
export const statsSystemQueryOptions = queryOptions({
    queryKey: ['stats', 'system'],
    queryFn: () => apiRequest<StatsSystem>('/api/v1/stats/system'),
});

// channelDailyQueryOptions 取单个渠道近 30 天的每日统计, 只在打开渠道详情的趋势图时使用。
export const channelDailyQueryOptions = (channelId: number) => queryOptions({
    queryKey: ['channels', 'daily', channelId],
    queryFn: () => apiRequest<ChannelDaily[]>(`/api/v1/channel/daily/${channelId}`),
});

// statsTotalQueryOptions 供页面查询和启动预取共享总计统计定义。
export const statsTotalQueryOptions = queryOptions({
    queryKey: ['stats', 'total'],
    queryFn: () => apiRequest<StatsTotal>('/api/v1/stats/total'),
});
