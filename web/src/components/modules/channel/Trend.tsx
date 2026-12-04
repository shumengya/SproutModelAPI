import { useMemo } from 'react';
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from 'recharts';
import { useTranslations } from 'use-intl';
import dayjs from 'dayjs';
import { useChannelDaily, type ChannelStatsFormatted } from '@/api/channel';
import { ChartContainer, ChartTooltip, ChartTooltipContent } from '@/components/ui/chart';
import { useTheme } from '@/provider/theme';

const DAYS = 30;

// ChannelTrend 展示单个渠道近 30 天的日均请求, 日均费用, 峰值日与今日统计, 以及每日请求趋势。
export function ChannelTrend({ channel }: { channel: ChannelStatsFormatted }) {
    const t = useTranslations('channel.stats');
    const { data } = useChannelDaily(channel.channel_id, true);
    // 订阅主题: 切换时 --chart-* 的取值会变, 需重渲染以重新取色。
    useTheme();

    // 后端只返回有请求的日子, 这里补齐 30 个日桶, 趋势图才是等距的。
    const summary = useMemo(() => {
        const byDate = new Map((data ?? []).map((item) => [item.date, item]));
        const today = dayjs().startOf('day');
        const points = Array.from({ length: DAYS }, (_, index) => {
            const date = today.subtract(DAYS - 1 - index, 'day');
            const item = byDate.get(date.format('YYYYMMDD'));
            return {
                date: date.format('MM/DD'),
                requests: item ? item.request_success + item.request_failed : 0,
                cost: item ? item.input_cost + item.output_cost : 0,
            };
        });
        const requests = points.reduce((sum, point) => sum + point.requests, 0);
        const cost = points.reduce((sum, point) => sum + point.cost, 0);
        const peak = points.reduce((best, point) => (point.requests > best.requests ? point : best), points[0]);
        return { points, requests, cost, peak, activeDays: points.filter((point) => point.requests > 0).length };
    }, [data]);

    const today = channel.today;
    const color = getComputedStyle(document.documentElement).getPropertyValue('--chart-1').trim();
    const money = (value: number) => (value > 0 && value < 0.01 ? value.toFixed(4) : value.toFixed(2));

    const tiles = [
        { label: t('dailyAvg'), value: (summary.requests / DAYS).toFixed(1), sub: t('activeDays', { count: summary.activeDays }) },
        { label: t('dailyAvgCost'), value: `${money(summary.cost / DAYS)}$`, sub: `Σ ${money(summary.cost)}$` },
        { label: t('peakDay'), value: summary.peak.requests > 0 ? summary.peak.requests.toLocaleString() : '-', sub: summary.peak.requests > 0 ? summary.peak.date : undefined },
        {
            label: t('today'),
            value: today.request_count.raw.toLocaleString(),
            sub: `${today.total_token.raw < 1000 ? today.total_token.raw : `${today.total_token.formatted.value}${today.total_token.formatted.unit}`} Token · ${money(today.total_cost.raw)}$`,
            failed: today.request_failed.raw,
        },
    ];

    return (
        <div className="flex flex-col gap-2 @2xl/stats:flex-1">
            <dl className="grid grid-cols-2 gap-2 @md/stats:grid-cols-4">
                {tiles.map((tile) => (
                    <div key={tile.label} className="flex flex-col rounded-2xl border bg-card p-3">
                        <dt className="truncate text-xs text-muted-foreground">{tile.label}</dt>
                        <dd className="mt-1 text-lg font-bold tabular-nums text-card-foreground">{tile.value}</dd>
                        <dd className="flex items-center gap-2 truncate text-[11px] tabular-nums text-muted-foreground">
                            {tile.sub}
                            {!!tile.failed && <span className="text-destructive">✕ {tile.failed}</span>}
                        </dd>
                    </div>
                ))}
            </dl>

            {summary.requests === 0 ? (
                <div className="flex h-40 items-center justify-center rounded-2xl border bg-card text-xs text-muted-foreground @2xl/stats:h-auto @2xl/stats:flex-1">
                    {t('noTrend')}
                </div>
            ) : (
                <div className="h-40 rounded-2xl border bg-card pt-3 pr-2 @2xl/stats:h-auto @2xl/stats:min-h-40 @2xl/stats:flex-1">
                    <ChartContainer config={{ requests: { label: t('totalRequests') } }} className="h-full w-full">
                        <AreaChart accessibilityLayer data={summary.points}>
                            <CartesianGrid strokeDasharray="3 3" vertical={false} />
                            <XAxis dataKey="date" tickLine={false} axisLine={false} minTickGap={24} />
                            <YAxis tickLine={false} axisLine={false} width={32} allowDecimals={false} />
                            <ChartTooltip cursor={false} content={<ChartTooltipContent indicator="line" />} />
                            <Area type="monotone" dataKey="requests" stroke={color} fill={color} fillOpacity={0.2} />
                        </AreaChart>
                    </ChartContainer>
                </div>
            )}
        </div>
    );
}
