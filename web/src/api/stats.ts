import { queryOptions, useQuery } from '@tanstack/react-query';
import { apiRequest } from './client';
import { statsDailyQueryOptions, statsModelsQueryOptions, statsSystemQueryOptions, statsTotalQueryOptions } from './queries';
import { formatCount, formatMoney, formatTime } from '@/lib/utils';

/**
 * 统计数据
 */
export interface StatsMetrics {
    input_token: number;
    output_token: number;
    input_cost: number;
    output_cost: number;
    wait_time: number;
    request_success: number;
    request_failed: number;
    cache_read_token: number;
    cache_write_token: number;
    first_token_time: number;
    first_token_count: number;
    stream_time: number;
    stream_token: number;
}

export interface StatsMetricsFormatted {
    input_token: ReturnType<typeof formatCount>;
    output_token: ReturnType<typeof formatCount>;
    input_cost: ReturnType<typeof formatMoney>;
    output_cost: ReturnType<typeof formatMoney>;
    wait_time: ReturnType<typeof formatTime>;
    request_success: ReturnType<typeof formatCount>;
    request_failed: ReturnType<typeof formatCount>;

    request_count: ReturnType<typeof formatCount>;
    total_token: ReturnType<typeof formatCount>;
    total_cost: ReturnType<typeof formatMoney>;

    // 下列是比率, 没数据时为 null, 由界面显示 "-"。
    success_rate: number | null; // 成功请求占全部请求的百分比。
    avg_latency: number | null; // 平均耗时 (毫秒): 请求级统计是整个请求, 渠道统计是到上游首个事件为止。
    avg_ttft: number | null; // 平均首字延迟 (毫秒)。
    output_speed: number | null; // 流式输出速度 (token/秒)。
    cache_rate: number | null; // 输入中命中缓存的比例 (百分比)。
}

// 后端只统计已结束的请求, 尚未返回的请求还没有耗时与成功与否, 直接从分母里去掉。
const concluded = (metrics: StatsMetrics) => metrics.request_success + metrics.request_failed;

// formatStatsMetrics 把一组累计统计格式化为界面展示字段，并补齐合计项与比率。
// 渠道、渠道模型和渠道凭据各自维护独立计数，均按同一口径展示。
export function formatStatsMetrics(metrics: StatsMetrics): StatsMetricsFormatted {
    const requests = concluded(metrics);
    return {
        input_token: formatCount(metrics.input_token),
        output_token: formatCount(metrics.output_token),
        total_token: formatCount(metrics.input_token + metrics.output_token),
        input_cost: formatMoney(metrics.input_cost),
        output_cost: formatMoney(metrics.output_cost),
        total_cost: formatMoney(metrics.input_cost + metrics.output_cost),
        wait_time: formatTime(metrics.wait_time),
        request_success: formatCount(metrics.request_success),
        request_failed: formatCount(metrics.request_failed),
        request_count: formatCount(requests),
        success_rate: requests > 0 ? (metrics.request_success / requests) * 100 : null,
        avg_latency: requests > 0 ? metrics.wait_time / requests : null,
        avg_ttft: metrics.first_token_count > 0 ? metrics.first_token_time / metrics.first_token_count : null,
        output_speed: metrics.stream_time > 0 ? (metrics.stream_token / metrics.stream_time) * 1000 : null,
        cache_rate: metrics.input_token > 0 ? (metrics.cache_read_token / metrics.input_token) * 100 : null,
    };
}

export interface StatsDaily extends StatsMetrics {
    date: string;
}
export interface StatsDailyResponse {
    max_request_count: number;
    items: StatsDaily[];
}
export interface StatsDailyFormatted extends StatsMetricsFormatted {
    date: string;
}
interface StatsDailyFormattedResponse {
    max_request_count: number;
    items: StatsDailyFormatted[];
}

export interface StatsTotal extends StatsMetrics {
    id: number;
}
type StatsTotalFormatted = StatsMetricsFormatted;

// StatsHour 是某个整点小时的统计, hour 为该小时起点的 Unix 秒。
export interface StatsHour extends StatsMetrics {
    hour: number;
}

// StatsSystem 是后端进程的运行指标。
export interface StatsSystem {
    cpu_percent: number; // 占整机 CPU 的百分比, -1 表示当前平台无法采集。
    num_cpu: number;
    memory_sys: number;
    memory_heap: number;
    goroutines: number;
    num_gc: number;
    uptime_seconds: number;
}

// StatsRange 是首页区间切换的选项: 近 24 小时按小时, 近 7 天按天, 其余按天。
export type StatsRange = '24h' | '7d' | '30d';

// ModelRequestCount 是区间内单个模型的请求数, 供模型占比图。
export interface ModelRequestCount {
    model: string;
    count: number;
}

/**
 * API Key 统计数据
 */
export interface StatsAPIKey extends StatsMetrics {
    api_key_id: number;
}

export interface StatsAPIKeyFormatted extends StatsMetricsFormatted {
    api_key_id: number;
}

// statsDailyFormattedQueryOptions 统一首页每日统计查询、格式化和刷新策略。
const statsDailyFormattedQueryOptions = queryOptions({
    ...statsDailyQueryOptions,
    select: (data): StatsDailyFormattedResponse => ({
        max_request_count: data.max_request_count,
        items: data.items.map((item): StatsDailyFormatted => ({
            ...formatStatsMetrics(item),
            date: item.date,
        })),
    }),
    refetchInterval: 3600000, // 1 小时
    refetchOnMount: 'always',
});

/**
 * 获取每日统计数据 Hook
 */
export function useStatsDaily() {
    const query = useQuery(statsDailyFormattedQueryOptions);
    return {
        ...query,
        data: query.data?.items,
        maxRequestCount: query.data?.max_request_count ?? 0,
    };
}




// statsTotalFormattedQueryOptions 统一首页总统计查询、格式化和刷新策略。
const statsTotalFormattedQueryOptions = queryOptions({
    ...statsTotalQueryOptions,
    select: (data): StatsTotalFormatted => formatStatsMetrics(data),
    refetchInterval: 10000,// 10 秒
    refetchOnMount: 'always',
});

/**
 * 获取总统计数据 Hook
 */
export function useStatsTotal() {
    return useQuery(statsTotalFormattedQueryOptions);
}



/**
 * 获取 API Key 统计数据列表 Hook
 */
export function useStatsAPIKey() {
    return useQuery({
        queryKey: ['stats', 'apikey'],
        queryFn: () => apiRequest<StatsAPIKey[]>('/api/v1/stats/apikey'),
        select: (data) => data.map((item): StatsAPIKeyFormatted => ({
            ...formatStatsMetrics(item),
            api_key_id: item.api_key_id,
        })),
        refetchInterval: 30000,
        refetchOnMount: 'always',
    });
}

// useStatsModels 获取所选区间内各模型的请求数。
export function useStatsModels(range: StatsRange) {
    return useQuery({ ...statsModelsQueryOptions(range), refetchInterval: 60000 });
}

// useStatsSystem 获取本进程的 CPU, 内存与协程数。
export function useStatsSystem() {
    return useQuery({ ...statsSystemQueryOptions, refetchInterval: 5000, refetchOnMount: 'always' });
}
