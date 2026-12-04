import { Fragment, type ReactNode } from 'react';
import { CheckCircle2, Clock, Database, Gauge, MessageSquare, Timer, XCircle, Zap } from 'lucide-react';
import { useTranslations } from 'use-intl';
import type { StatsRange } from '@/api/stats';
import { cn, formatCount, formatLatency } from '@/lib/utils';
import { useHomeViewStore, type StatsGranularity } from './store';
import { useStatsSeries } from './series';

const RANGES: StatsRange[] = ['24h', '7d', '30d'];
const GRANULARITIES: StatsGranularity[] = ['hour', 'day'];

// TextToggle 是以 / 分隔的文字切换, 与趋势图的指标切换同一外观; 不可选的项置灰。
function TextToggle<T extends string>({ options, value, onChange, label, isDisabled }: {
    options: T[];
    value: T;
    onChange: (value: T) => void;
    label: (value: T) => string;
    isDisabled?: (value: T) => boolean;
}) {
    return (
        <div className="flex shrink-0 items-center text-sm">
            {options.map((option, index) => (
                <Fragment key={option}>
                    {index > 0 && <span aria-hidden="true" className="mx-1 text-muted-foreground/50">/</span>}
                    <button
                        type="button"
                        onClick={() => onChange(option)}
                        disabled={isDisabled?.(option)}
                        aria-pressed={value === option}
                        className={cn(
                            'font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40',
                            value === option ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
                        )}
                    >
                        {label(option)}
                    </button>
                </Fragment>
            ))}
        </div>
    );
}

// compact 把计数写成 1.23K 一类短文本; 千以下的整数原样显示, 避免 "12.00"。
const compact = (value: number) => {
    if (value < 1000 && Number.isInteger(value)) return String(value);
    const { formatted } = formatCount(value);
    return `${formatted.value}${formatted.unit}`;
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

    const items: { label: string; value: string; hint?: string; icon: ReactNode; tone?: string }[] = [
        {
            label: t('successRate'),
            value: total.success_rate === null ? '-' : `${total.success_rate.toFixed(1)}%`,
            hint: t('successHint', { count: compact(total.request_success.raw) }),
            icon: <CheckCircle2 className="size-4" />,
            tone: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
        },
        {
            label: t('failed'),
            value: compact(total.request_failed.raw),
            hint: t('failedHint', { rate: failedRate.toFixed(1) }),
            icon: <XCircle className="size-4" />,
            tone: 'bg-destructive/10 text-destructive',
        },
        {
            label: t('avgLatency'),
            value: formatLatency(total.avg_latency),
            hint: t('latencyHint'),
            icon: <Clock className="size-4" />,
        },
        {
            label: t('avgTtft'),
            value: formatLatency(total.avg_ttft),
            hint: t('ttftHint'),
            icon: <Zap className="size-4" />,
        },
        {
            label: t('outputSpeed'),
            value: total.output_speed === null ? '-' : `${total.output_speed.toFixed(1)} t/s`,
            hint: t('speedHint'),
            icon: <Gauge className="size-4" />,
        },
        {
            label: t('rpm'),
            value: (requests / series.minutes).toFixed(2),
            hint: t('requestsHint', { count: compact(requests) }),
            icon: <MessageSquare className="size-4" />,
        },
        {
            label: t('tpm'),
            value: compact(Math.round(tokens / series.minutes)),
            hint: t('tokensHint', { count: compact(tokens) }),
            icon: <Timer className="size-4" />,
        },
        {
            label: t('cacheRate'),
            value: total.cache_rate === null ? '-' : `${total.cache_rate.toFixed(1)}%`,
            hint: t('cacheHint', { read: compact(series.totalRaw.cache_read_token), write: compact(series.totalRaw.cache_write_token) }),
            icon: <Database className="size-4" />,
        },
    ];

    return (
        <section className="rounded-3xl border border-border bg-card p-4 text-card-foreground">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                <h3 className="text-base font-semibold">{t('title')}</h3>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                    <TextToggle options={RANGES} value={range} onChange={setRange} label={(value) => t(`range.${value}`)} />
                    <span aria-hidden="true" className="h-4 w-px bg-border" />
                    <TextToggle
                        options={GRANULARITIES}
                        value={activeGranularity}
                        onChange={setGranularity}
                        label={(value) => t(`granularity.${value}`)}
                        // 近 24 小时只有小时桶, 近 30 天只有天桶 (小时表只保留一个月, 720 个点也看不清)。
                        isDisabled={(value) => range !== '7d' && value !== activeGranularity}
                    />
                </div>
            </div>

            <dl className="grid grid-cols-2 gap-3 @xl/home:grid-cols-4">
                {items.map((item) => (
                    <div key={item.label} className="flex min-w-0 items-center gap-2.5 rounded-2xl border border-border/60 bg-background/60 p-3">
                        <div className={cn('flex size-9 shrink-0 items-center justify-center rounded-xl', item.tone ?? 'bg-primary/10 text-primary')}>
                            {item.icon}
                        </div>
                        <div className="min-w-0">
                            <dt className="truncate text-xs text-muted-foreground">{item.label}</dt>
                            <dd className="truncate text-lg font-semibold tabular-nums">{item.value}</dd>
                            {item.hint && <dd className="truncate text-[11px] text-muted-foreground">{item.hint}</dd>}
                        </div>
                    </div>
                ))}
            </dl>
        </section>
    );
}
