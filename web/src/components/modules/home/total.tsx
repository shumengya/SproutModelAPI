import {
    Activity,
    MessageSquare,
    Clock,
    ArrowDownToLine,
    ChartColumnBig,
    Bot,
    ArrowUpFromLine,
    Rewind,
    DollarSign,
    FastForward
} from 'lucide-react';
import { useTranslations } from 'use-intl';
import { useStatsTotal } from '@/api/stats';
import { AnimatedNumber } from '@/components/common/AnimatedNumber';

// Total 展示累计的请求, 总量, 输入和输出四组指标卡片。
export function Total() {
    const { data: stats } = useStatsTotal();
    const t = useTranslations('home.total');

    const failed = stats?.request_failed;
    // 全局失败次数挂在请求次数下面, 不单独占一格; 千次以下显示整数。
    const failedHint = failed && failed.raw > 0
        ? t('failedHint', { count: failed.raw < 1000 ? String(failed.raw) : `${failed.formatted.value}${failed.formatted.unit}` })
        : undefined;

    const cards: {
        title: string;
        headerIcon: typeof Activity;
        items: { label: string; metric?: { formatted: { value: string; unit: string } }; icon: typeof Activity; bgColor: string; hint?: string }[];
    }[] = [
        {
            title: t('requestStats'),
            headerIcon: Activity,
            items: [
                { label: t('requestCount'), metric: stats?.request_count, icon: MessageSquare, bgColor: 'bg-primary/10', hint: failedHint },
                { label: t('timeConsumed'), metric: stats?.wait_time, icon: Clock, bgColor: 'bg-accent/10' },
            ],
        },
        {
            title: t('totalStats'),
            headerIcon: ChartColumnBig,
            items: [
                { label: t('totalToken'), metric: stats?.total_token, icon: Bot, bgColor: 'bg-chart-1/10' },
                { label: t('totalCost'), metric: stats?.total_cost, icon: DollarSign, bgColor: 'bg-chart-2/10' },
            ],
        },
        {
            title: t('inputStats'),
            headerIcon: ArrowDownToLine,
            items: [
                { label: t('inputTokens'), metric: stats?.input_token, icon: Rewind, bgColor: 'bg-chart-3/10' },
                { label: t('inputCost'), metric: stats?.input_cost, icon: DollarSign, bgColor: 'bg-chart-3/10' },
            ],
        },
        {
            title: t('outputStats'),
            headerIcon: ArrowUpFromLine,
            items: [
                { label: t('outputTokens'), metric: stats?.output_token, icon: FastForward, bgColor: 'bg-chart-4/10' },
                { label: t('outputCost'), metric: stats?.output_cost, icon: DollarSign, bgColor: 'bg-chart-4/10' },
            ],
        },
    ];

    return (
        <div className="grid grid-cols-1 @xl/home:grid-cols-2 @3xl/home:grid-cols-4 gap-4">
            {cards.map((card) => (
                <section
                    key={card.title}
                    className="rounded-3xl bg-card border-border border p-5 text-card-foreground flex flex-col gap-4"
                >
                    <div className="flex items-center gap-2 border-b border-border/50 pb-3">
                        <card.headerIcon className="w-4 h-4 text-muted-foreground" />
                        <h3 className="font-medium text-sm">{card.title}</h3>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                        {card.items.map((item) => (
                            <div key={item.label} className="flex min-w-0 items-center gap-2.5">
                                <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 text-primary ${item.bgColor}`}>
                                    <item.icon className="w-4 h-4" />
                                </div>
                                <div className="flex flex-col min-w-0">
                                    <span className="truncate text-xs text-muted-foreground">{item.label}</span>
                                    <div className="flex items-baseline gap-1 whitespace-nowrap">
                                        <span className="text-xl">
                                            <AnimatedNumber value={item.metric?.formatted.value} />
                                        </span>
                                        {/* 计数在千位以下 unit 为空串, 空 span 仍是 flex 项, 会多出 gap-1 的间距。 */}
                                        {item.metric?.formatted.unit && (
                                            <span className="text-sm text-muted-foreground">{item.metric.formatted.unit}</span>
                                        )}
                                    </div>
                                    {item.hint && <span className="truncate text-[11px] text-destructive">{item.hint}</span>}
                                </div>
                            </div>
                        ))}
                    </div>
                </section>
            ))}
        </div>
    );
}
