import type { ComponentType } from 'react';
import { CheckCircle2, Clock, Database, Gauge, LayoutDashboard, MessageSquare, Timer, XCircle, Zap } from 'lucide-react';
import { useTranslations } from 'use-intl';
import type { StatsRange } from '@/api/stats';
import { cn, formatLatency, formatShortCount } from '@/lib/utils';
import { useHomeViewStore, type StatsGranularity } from './store';
import { useStatsSeries } from './series';
import { Section, Segmented } from './section';

const RANGES: StatsRange[] = ['24h', '7d', '30d'];
const GRANULARITIES: StatsGranularity[] = ['hour', 'day'];

const compact = (value: number) => {
    const { value: text, unit } = formatShortCount(value);
    return `${text}${unit}`;
};

// Overview 展示所选区间内的成功率, 耗时, 吞吐与缓存命中等指标, 并承载首页的区间与粒度切换。
export function Overview() {
    const t = useTranslations('home.overview');
    const series = useStatsSeries();
    const range = useHomeViewStore((state) => state.statsRange);
    const setRange = useHomeViewStore((state) => state.setStatsRange);
    const setGranularity = useHomeViewStore((state) => state.setStatsGranularity);
    const total = series.total;

    // 实际生效的粒度: 只有近 7 天能在两者之间切换。
    const activeGranularity: StatsGranularity = series.hourly ? 'hour' : 'day';
    const requests = total.request_count.raw;
    const tokens = total.total_token.raw;
    const failedRate = requests > 0 ? (total.request_failed.raw / requests) * 100 : 0;

    const items: { label: string; value: string; hint?: string; icon: ComponentType<{ className?: string }>; tone: string }[] = [
        {
            label: t('successRate'),
            value: total.success_rate === null ? '-' : `${total.success_rate.toFixed(1)}%`,
            hint: t('successHint', { count: compact(total.request_success.raw) }),
            icon: CheckCircle2,
            tone: 'text-emerald-600 dark:text-emerald-400',
        },
        {
            label: t('failed'),
            value: compact(total.request_failed.raw),
            hint: t('failedHint', { rate: failedRate.toFixed(1) }),
            icon: XCircle,
            tone: 'text-destructive',
        },
        { label: t('avgLatency'), value: formatLatency(total.avg_latency), hint: t('latencyHint'), icon: Clock, tone: 'text-violet-600 dark:text-violet-400' },
        { label: t('avgTtft'), value: formatLatency(total.avg_ttft), hint: t('ttftHint'), icon: Zap, tone: 'text-amber-600 dark:text-amber-400' },
        {
            label: t('outputSpeed'),
            value: total.output_speed === null ? '-' : `${total.output_speed.toFixed(1)} t/s`,
            hint: t('speedHint'),
            icon: Gauge,
            tone: 'text-sky-600 dark:text-sky-400',
        },
        {
            label: t('rpm'),
            value: (requests / series.minutes).toFixed(2),
            hint: t('requestsHint', { count: compact(requests) }),
            icon: MessageSquare,
            tone: 'text-primary',
        },
        {
            label: t('tpm'),
            value: compact(Math.round(tokens / series.minutes)),
            hint: t('tokensHint', { count: compact(tokens) }),
            icon: Timer,
            tone: 'text-primary',
        },
        {
            label: t('cacheRate'),
            value: total.cache_rate === null ? '-' : `${total.cache_rate.toFixed(1)}%`,
            hint: t('cacheHint', { read: compact(series.totalRaw.cache_read_token), write: compact(series.totalRaw.cache_write_token) }),
            icon: Database,
            tone: 'text-teal-600 dark:text-teal-400',
        },
    ];

    return (
        <Section
            title={t('title')}
            icon={LayoutDashboard}
            actions={(
                <div className="flex flex-wrap items-center gap-2">
                    <Segmented options={RANGES} value={range} onChange={setRange} label={(value) => t(`range.${value}`)} />
                    <Segmented
                        options={GRANULARITIES}
                        value={activeGranularity}
                        onChange={setGranularity}
                        label={(value) => t(`granularity.${value}`)}
                        // 近 24 小时只有小时桶, 近 30 天只有天桶 (小时表只保留一个月, 720 个点也看不清)。
                        isDisabled={(value) => range !== '7d' && value !== activeGranularity}
                    />
                </div>
            )}
        >
            <dl className="grid grid-cols-2 gap-3 @3xl/home:grid-cols-4">
                {items.map((item) => (
                    <div key={item.label} className="min-w-0 rounded-2xl bg-muted/50 px-4 py-3.5">
                        <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
                            <item.icon className={cn('size-3.5 shrink-0', item.tone)} />
                            <span className="truncate">{item.label}</span>
                        </dt>
                        <dd className="mt-1.5 truncate text-xl font-semibold tracking-tight tabular-nums @xl/home:text-2xl">{item.value}</dd>
                        {item.hint && <dd className="mt-0.5 truncate text-[11px] text-muted-foreground">{item.hint}</dd>}
                    </div>
                ))}
            </dl>
        </Section>
    );
}
