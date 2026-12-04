import { useId } from 'react';
import { TrendingUp } from 'lucide-react';
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from 'recharts';
import { useTranslations } from 'use-intl';
import { ChartContainer, ChartTooltip, ChartTooltipContent } from '@/components/ui/chart';
import { AnimatedNumber } from '@/components/common/AnimatedNumber';
import { formatCount, formatShortCount } from '@/lib/utils';
import { useTheme } from '@/provider/theme';
import { useHomeViewStore, type ChartMetric } from './store';
import { MetricTabs } from './metric-tabs';
import { useStatsSeries } from './series';
import { Section } from './section';

const CHART_METRICS: ChartMetric[] = ['cost', 'count', 'tokens', 'success', 'failed'];

const METRIC_FIELDS = { cost: 'total_cost', count: 'request_count', tokens: 'total_token', failed: 'request_failed' } as const;

const CHART_COLORS: Record<ChartMetric, string> = { cost: '--chart-1', count: '--chart-2', tokens: '--chart-3', success: '--chart-4', failed: '--destructive' };

// formatMoneyTick 写坐标轴上的金额: 小额保留三位有效数字, 两位小数会把 0.005 和 0.01 都写成 0.01。
const formatMoneyTick = (value: number) => {
    if (value < 1000) return `${Number(value.toPrecision(3))}$`;
    const { formatted } = formatCount(value);
    return `${formatted.value}${formatted.unit}$`;
};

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
        { label: t('totalRequests'), value: formatShortCount(series.total.request_count.raw) },
        { label: t('totalCost'), value: series.total.total_cost.formatted },
        { label: t('totalTokens'), value: series.total.total_token.formatted },
    ];

    return (
        <Section
            title={t('title')}
            icon={TrendingUp}
            actions={<MetricTabs value={metricType} onChange={setMetricType} options={CHART_METRICS} />}
            className="pb-2"
        >
            <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
                <div className="flex gap-6">
                    {summary.map(({ label, value }) => (
                        <div key={label}>
                            <div className="text-xs text-muted-foreground">{label}</div>
                            <div className="mt-0.5 flex items-baseline gap-0.5 text-xl font-semibold tracking-tight tabular-nums">
                                <AnimatedNumber value={value.value} />
                                {value.unit && <span className="text-sm font-medium text-muted-foreground">{value.unit}</span>}
                            </div>
                        </div>
                    ))}
                </div>
                <span className="rounded-full bg-muted px-2.5 py-1 text-xs text-muted-foreground">{tRange(series.range)}</span>
            </div>

            <ChartContainer config={{ value: { label: tMetric(metricType) } }} className="h-56 w-full">
                <AreaChart accessibilityLayer data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <defs>
                        {/* 停靠点取实际色值而非 var(): snapdom 不解析 defs 内的 var(), 截图会落回黑色。 */}
                        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor={chartColor} stopOpacity={0.45} />
                            <stop offset="100%" stopColor={chartColor} stopOpacity={0.02} />
                        </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="date" tickLine={false} axisLine={false} minTickGap={24} tickMargin={8} />
                    <YAxis
                        tickLine={false}
                        axisLine={false}
                        width={52}
                        tickCount={4}
                        domain={metricType === 'success' ? [0, 100] : undefined}
                        allowDecimals={metricType === 'cost'}
                        tickFormatter={(value: number) => {
                            if (metricType === 'success') return `${value}%`;
                            if (metricType === 'cost') return formatMoneyTick(value);
                            const formatted = formatShortCount(value);
                            return `${formatted.value}${formatted.unit}`;
                        }}
                    />
                    <ChartTooltip
                        cursor={{ stroke: chartColor, strokeOpacity: 0.35 }}
                        content={<ChartTooltipContent
                            indicator="line"
                            formatter={(value) => metricType === 'success'
                                ? `${Number(value).toFixed(1)}%`
                                : metricType === 'cost' ? `${Number(value).toFixed(4)}$` : Number(value).toLocaleString()}
                        />}
                    />
                    <Area type="monotone" dataKey="value" stroke={chartColor} strokeWidth={2} fill={`url(#${gradientId})`} connectNulls={false} />
                </AreaChart>
            </ChartContainer>
        </Section>
    );
}
