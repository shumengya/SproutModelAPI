import type { ComponentType, ReactNode } from 'react';
import { Activity, Clock, Coins, DollarSign } from 'lucide-react';
import { useTranslations } from 'use-intl';
import { useStatsTotal } from '@/api/stats';
import { AnimatedNumber } from '@/components/common/AnimatedNumber';
import { cn, formatLatency, formatShortCount } from '@/lib/utils';

type Formatted = { value: string; unit: string };

const text = ({ value, unit }: Formatted) => `${value}${unit}`;

// Total 以四张大数字卡片展示累计的请求, Token, 费用与耗时, 次要行给出成功率与输入输出拆分。
export function Total() {
    const { data: stats } = useStatsTotal();
    const t = useTranslations('home.total');

    const cards: { label: string; icon: ComponentType<{ className?: string }>; tone: string; value?: Formatted; sub?: ReactNode }[] = [
        {
            label: t('requestCount'),
            icon: Activity,
            tone: 'bg-primary/12 text-primary',
            value: stats && formatShortCount(stats.request_count.raw),
            sub: stats && (
                <>
                    <span>{t('successRate', { rate: stats.success_rate === null ? '-' : stats.success_rate.toFixed(1) })}</span>
                    {stats.request_failed.raw > 0 && (
                        <span className="text-destructive">{t('failed', { count: text(formatShortCount(stats.request_failed.raw)) })}</span>
                    )}
                </>
            ),
        },
        {
            label: t('totalToken'),
            icon: Coins,
            tone: 'bg-sky-500/12 text-sky-600 dark:text-sky-400',
            value: stats?.total_token.formatted,
            sub: stats && (
                <>
                    <span>{t('input', { value: text(stats.input_token.formatted) })}</span>
                    <span>{t('output', { value: text(stats.output_token.formatted) })}</span>
                </>
            ),
        },
        {
            label: t('totalCost'),
            icon: DollarSign,
            tone: 'bg-amber-500/12 text-amber-600 dark:text-amber-400',
            value: stats?.total_cost.formatted,
            sub: stats && (
                <>
                    <span>{t('input', { value: text(stats.input_cost.formatted) })}</span>
                    <span>{t('output', { value: text(stats.output_cost.formatted) })}</span>
                </>
            ),
        },
        {
            label: t('timeConsumed'),
            icon: Clock,
            tone: 'bg-violet-500/12 text-violet-600 dark:text-violet-400',
            value: stats?.wait_time.formatted,
            sub: stats && <span>{t('avgPerRequest', { value: formatLatency(stats.avg_latency) })}</span>,
        },
    ];

    return (
        <div className="grid grid-cols-2 gap-3 @3xl/home:grid-cols-4 @3xl/home:gap-4">
            {cards.map((card) => (
                <section key={card.label} className="flex min-w-0 flex-col gap-3 rounded-3xl border border-border/70 bg-card p-4 text-card-foreground shadow-xs @xl/home:p-5">
                    <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-medium text-muted-foreground @xl/home:text-sm">{card.label}</span>
                        <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-xl', card.tone)}>
                            <card.icon className="size-4" />
                        </span>
                    </div>
                    <div className="flex items-baseline gap-1 whitespace-nowrap">
                        <span className="text-2xl font-semibold tracking-tight tabular-nums @xl/home:text-3xl">
                            <AnimatedNumber value={card.value?.value} />
                        </span>
                        {card.value?.unit && <span className="text-sm font-medium text-muted-foreground">{card.value.unit}</span>}
                    </div>
                    <div className="flex min-w-0 flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground tabular-nums @xl/home:text-xs">
                        {card.sub}
                    </div>
                </section>
            ))}
        </div>
    );
}
