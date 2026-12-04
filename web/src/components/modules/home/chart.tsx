import { Fragment, useId } from 'react';
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from 'recharts';
import { useTranslations } from 'use-intl';
import { ChartContainer, ChartTooltip, ChartTooltipContent } from '@/components/ui/chart';
import { AnimatedNumber } from '@/components/common/AnimatedNumber';
import { formatCount, formatMoney } from '@/lib/utils';
import { useTheme } from '@/provider/theme';
import { useHomeViewStore, type ChartMetric } from './store';
import { MetricTabs } from './metric-tabs';
import { useStatsSeries } from './series';

const CHART_METRICS: ChartMetric[] = ['cost', 'count', 'tokens', 'success', 'failed'];

const METRIC_FIELDS = { cost: 'total_cost', count: 'request_count', tokens: 'total_token', failed: 'request_failed' } as const;

const CHART_COLORS: Record<ChartMetric, string> = { cost: '--chart-1', count: '--chart-2', tokens: '--chart-3', success: '--chart-4', failed: '--destructive' };

// StatsChart 展示选定指标在首页所选区间内的趋势, 并汇总该区间的请求, 金额和 Token。
export function StatsChart() {
    const series = useStatsSeries();
    const t = useTranslations('home.chart');
    const tMetric = useTranslations('home.metric');
    const tRange = useTranslations('home.overview.range');
    // 订阅主题: 切换时 :root 上 --chart-* 的取值会变, 需重渲染以重新取色。
    useTheme();
    // 屏内图表与分享舞台副本同时存在, 渐变 id 需唯一, 避免 url(#id) 指向另一份 defs。
    const gradientId = `fillMetric-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;

    const metricType = useHomeViewStore((state) => state.chartMetricType);
    const setMetricType = useHomeViewStore((state) => state.setChartMetricType);

    // 图表从首个有请求的点前一个开始, 避免开头一长段零值; 汇总仍按整个区间统计。
    const firstUsage = series.points.findIndex((item) => item.stat.request_count.raw > 0);
    const chartData = series.points
        .slice(firstUsage === -1 ? Math.max(series.points.length - 1, 0) : Math.max(firstUsage - 1, 0))
        .map((item) => ({
            date: item.label,
            // 成功率在没有请求的桶里没有意义, 记为 null 让折线断开, 而不是画成 0%。
            value: metricType === 'success'
                ? item.stat.success_rate
                : item.stat[METRIC_FIELDS[metricType]].raw,
        }));

    const chartColor = getComputedStyle(document.documentElement).getPropertyValue(CHART_COLORS[metricType]).trim();
    const summary = [
        { label: t('totalRequests'), metric: series.total.request_count },
        { label: t('totalCost'), metric: series.total.total_cost },
        { label: t('totalTokens'), metric: series.total.total_token },
    ];

    return (
        <div className="rounded-3xl bg-card border-border border pt-2 pb-0 text-card-foreground">
            <div className="px-4 pb-2 space-y-2">
                <div className="flex justify-between items-center">
                    <h3 className="font-semibold text-base">{t('title')}</h3>
                    <MetricTabs value={metricType} onChange={setMetricType} options={CHART_METRICS} />
                </div>

                <div className="flex justify-between items-start">
                    <div className="flex gap-2 text-sm">
                        {summary.map(({ label, metric }, index) => (
                            <Fragment key={label}>
                                {index > 0 && <div className="w-px bg-border self-stretch" />}
                                <div>
                                    <div className="text-xs text-muted-foreground">{label}</div>
                                    <div className="text-xl font-semibold">
                                        <AnimatedNumber value={metric.formatted.value} />
                                        <span className="ml-0.5 text-sm text-muted-foreground">{metric.formatted.unit}</span>
                                    </div>
                                </div>
                            </Fragment>
                        ))}
                    </div>
                    <div className="text-sm">
                        <div className="text-xs text-muted-foreground">{t('timePeriod')}</div>
                        <div className="text-base font-semibold">{tRange(series.range)}</div>
                    </div>
                </div>
            </div>

            <ChartContainer config={{ value: { label: tMetric(metricType) } }} className="h-40 w-full">
                <AreaChart accessibilityLayer data={chartData}>
                    <defs>
                        {/* 停靠点取实际色值而非 var(): snapdom 不解析 defs 内的 var(), 截图会落回黑色。 */}
                        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor={chartColor} stopOpacity={1.0} />
                            <stop offset="95%" stopColor={chartColor} stopOpacity={0.1} />
                        </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="date" tickLine={false} axisLine={false} minTickGap={24} />
                    <YAxis
                        tickLine={false}
                        axisLine={false}
                        domain={metricType === 'success' ? [0, 100] : undefined}
                        tickFormatter={(value: number) => {
                            if (metricType === 'success') return `${value}%`;
                            const formatted = metricType === 'cost' ? formatMoney(value) : formatCount(value);
                            return `${formatted.formatted.value}${formatted.formatted.unit}`;
                        }}
                    />
                    <ChartTooltip
                        cursor={false}
                        content={<ChartTooltipContent
                            indicator="line"
                            formatter={(value) => metricType === 'success'
                                ? `${Number(value).toFixed(1)}%`
                                : metricType === 'cost' ? `${Number(value).toFixed(4)}$` : Number(value).toLocaleString()}
                        />}
                    />
                    <Area type="monotone" dataKey="value" stroke={chartColor} fill={`url(#${gradientId})`} connectNulls={false} />
                </AreaChart>
            </ChartContainer>
        </div>
    );
}
