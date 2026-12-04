import { PieChart as PieIcon } from 'lucide-react';
import { Cell, Pie, PieChart } from 'recharts';
import { useTranslations } from 'use-intl';
import { useStatsModels } from '@/api/stats';
import { ChartContainer, ChartTooltip, ChartTooltipContent } from '@/components/ui/chart';
import { useTheme } from '@/provider/theme';
import { useHomeViewStore } from './store';
import { Section } from './section';

// 饼图只画前 5 个模型, 其余并成 "其他", 切片太多颜色就分不清了。
const TOP = 5;
// 主题的 --chart-* 是同一色相的五档绿, 切片挨在一起分不清, 占比图单独用一组色相拉开的颜色, 深浅主题下都够醒目。
const COLORS = ['#56A86B', '#4C9BE0', '#E3A03A', '#9A7BD8', '#E07A8A'];

// ModelShare 以环形图展示所选区间内各模型的请求次数占比。
export function ModelShare() {
    const t = useTranslations('home.models');
    const tRange = useTranslations('home.overview.range');
    const range = useHomeViewStore((state) => state.statsRange);
    const { data } = useStatsModels(range);
    // 订阅主题: "其他" 取 --muted-foreground, 切换主题后需重新取色。
    useTheme();

    const items = data ?? [];
    const total = items.reduce((sum, item) => sum + item.count, 0);
    const rest = items.slice(TOP).reduce((sum, item) => sum + item.count, 0);
    // 填色取实际色值而非 var(): 分享截图的 snapdom 不解析 SVG 属性里的 var()。
    const otherColor = getComputedStyle(document.documentElement).getPropertyValue('--muted-foreground').trim();
    const slices = [
        ...items.slice(0, TOP).map((item, index) => ({ name: item.model, value: item.count, color: COLORS[index] })),
        ...(rest > 0 ? [{ name: t('other'), value: rest, color: otherColor }] : []),
    ];

    return (
        <Section
            title={t('title')}
            icon={PieIcon}
            actions={<span className="rounded-full bg-muted px-2.5 py-1 text-xs text-muted-foreground">{tRange(range)}</span>}
            className="flex flex-col"
        >
            {total === 0 ? (
                <div className="flex flex-1 items-center justify-center py-10 text-sm text-muted-foreground">{t('noData')}</div>
            ) : (
                <div className="flex flex-1 flex-col items-center gap-5 @md/home:flex-row">
                    <div className="relative shrink-0">
                        <ChartContainer config={{ value: { label: t('title') } }} className="aspect-square h-44">
                            <PieChart>
                                <ChartTooltip
                                    cursor={false}
                                    content={<ChartTooltipContent hideLabel nameKey="name" formatter={(value, name) => `${name}: ${Number(value).toLocaleString()}`} />}
                                />
                                <Pie data={slices} dataKey="value" nameKey="name" innerRadius="64%" outerRadius="100%" paddingAngle={2} cornerRadius={4} strokeWidth={0}>
                                    {slices.map((slice) => <Cell key={slice.name} fill={slice.color} />)}
                                </Pie>
                            </PieChart>
                        </ChartContainer>
                        {/* 环心写区间总请求数。 */}
                        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                            <span className="text-xl font-semibold tabular-nums">{total.toLocaleString()}</span>
                            <span className="text-[11px] text-muted-foreground">{t('total')}</span>
                        </div>
                    </div>

                    <ul className="w-full min-w-0 flex-1 space-y-2.5 text-sm">
                        {slices.map((slice) => {
                            const share = (slice.value / total) * 100;
                            return (
                                <li key={slice.name} className="min-w-0">
                                    <div className="flex min-w-0 items-center gap-2">
                                        <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: slice.color }} />
                                        <span className="min-w-0 flex-1 truncate" title={slice.name}>{slice.name}</span>
                                        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{t('requests', { count: slice.value.toLocaleString() })}</span>
                                        <span className="w-12 shrink-0 text-right text-xs font-medium tabular-nums">{share.toFixed(1)}%</span>
                                    </div>
                                    <div className="mt-1 ml-4.5 h-1 overflow-hidden rounded-full bg-muted">
                                        <div className="h-full rounded-full" style={{ width: `${share}%`, backgroundColor: slice.color }} />
                                    </div>
                                </li>
                            );
                        })}
                    </ul>
                </div>
            )}
        </Section>
    );
}
