import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { statsDailyQueryOptions, statsHoursQueryOptions } from '@/api/queries';
import { formatStatsMetrics, type StatsMetrics, type StatsMetricsFormatted, type StatsRange } from '@/api/stats';
import { useHomeViewStore } from './store';

// SeriesPoint 是概况与趋势图共用的一个时间桶。
export interface SeriesPoint {
    label: string; // 横轴刻度。
    stat: StatsMetricsFormatted;
}

const EMPTY: StatsMetrics = {
    input_token: 0, output_token: 0, input_cost: 0, output_cost: 0, wait_time: 0, request_success: 0, request_failed: 0,
    cache_read_token: 0, cache_write_token: 0, first_token_time: 0, first_token_count: 0, stream_time: 0, stream_token: 0,
};

const sum = (items: StatsMetrics[]) => items.reduce<StatsMetrics>((total, item) => {
    const next = { ...total };
    for (const key of Object.keys(EMPTY) as (keyof StatsMetrics)[]) next[key] += item[key];
    return next;
}, EMPTY);

const RANGE_DAYS: Record<StatsRange, number> = { '24h': 1, '7d': 7, '30d': 30 };

// useStatsSeries 按首页选定的区间与粒度给出时间桶 (缺数据的桶补零) 和整个区间的汇总。
// 小时粒度取小时统计表, 天粒度取每日统计; 近 24 小时只有小时粒度, 近 30 天只有天粒度。
export function useStatsSeries() {
    const range = useHomeViewStore((state) => state.statsRange);
    const granularity = useHomeViewStore((state) => state.statsGranularity);
    const hourly = range === '24h' || (range === '7d' && granularity === 'hour');
    const hours = useQuery({ ...statsHoursQueryOptions(range === '30d' ? '7d' : range), enabled: hourly, refetchInterval: 60000 });
    const daily = useQuery({ ...statsDailyQueryOptions, enabled: !hourly, refetchInterval: 60000 });

    return useMemo(() => {
        const days = RANGE_DAYS[range];
        let buckets: { label: string; metrics: StatsMetrics }[];
        if (hourly) {
            const byHour = new Map((hours.data ?? []).map((item) => [item.hour, item]));
            const current = dayjs().startOf('hour');
            buckets = Array.from({ length: days * 24 }, (_, index) => {
                const start = current.subtract(days * 24 - 1 - index, 'hour');
                return {
                    label: start.format(days === 1 ? 'H:00' : 'MM/DD H:00'),
                    metrics: byHour.get(start.unix()) ?? EMPTY,
                };
            });
        } else {
            const byDate = new Map((daily.data?.items ?? []).map((item) => [item.date, item]));
            const today = dayjs().startOf('day');
            buckets = Array.from({ length: days }, (_, index) => {
                const date = today.subtract(days - 1 - index, 'day');
                return { label: date.format('MM/DD'), metrics: byDate.get(date.format('YYYYMMDD')) ?? EMPTY };
            });
        }
        const totalRaw = sum(buckets.map((bucket) => bucket.metrics));
        return {
            range,
            hourly,
            minutes: days * 24 * 60, // 区间总分钟数, 平均 RPM / TPM 的分母。
            points: buckets.map(({ label, metrics }): SeriesPoint => ({ label, stat: formatStatsMetrics(metrics) })),
            total: formatStatsMetrics(totalRaw),
            totalRaw, // 格式化结果不含缓存读写 Token, 概况需要原始累计。
            isLoading: hourly ? hours.isLoading : daily.isLoading,
        };
    }, [range, hourly, hours.data, hours.isLoading, daily.data, daily.isLoading]);
}
