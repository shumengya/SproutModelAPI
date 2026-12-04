import { Cell, Pie, PieChart } from 'recharts';
import { useTranslations } from 'use-intl';
import { useStatsModels } from '@/api/stats';
import { ChartContainer, ChartTooltip, ChartTooltipContent } from '@/components/ui/chart';
import { useTheme } from '@/provider/theme';
import { useHomeViewStore } from './store';

// 饼图只画前 5 个模型, 其余并成 "其他", 切片太多颜色就分不清了。
const TOP = 5;
const COLORS = ['--chart-1', '--chart-2', '--chart-3', '--chart-4', '--chart-5'];

// ModelShare 以环形图展示所选区间内各模型的请求次数占比。
export function ModelShare() {
    const t = useTranslations('home.models');
    const tRange = useTranslations('home.overview.range');
    const range = useHomeViewStore((state) => state.statsRange);
    const { data } = useStatsModels(range);
    // 订阅主题: 切换时 --chart-* 的取值会变, 需重渲染以重新取色。
    useTheme();

    const items = data ?? [];
    const total = items.reduce((sum, item) => sum + item.count, 0);
    const rest = items.slice(TOP).reduce((sum, item) => sum + item.count, 0);
    const style = getComputedStyle(document.documentElement);
    // 填色取实际色值而非 var(): 分享截图的 snapdom 不解析 SVG 属性里的 var()。
    const slices = [
        ...items.slice(0, TOP).map((item, index) => ({ name: item.model, value: item.count, color: style.getPropertyValue(COLORS[index]).trim() })),
        ...(rest > 0 ? [{ name: t('other'), value: rest, color: style.getPropertyValue('--muted-foreground').trim() }] : []),
    ];

    return (
        <section className="flex flex-col rounded-3xl border border-border bg-card p-4 text-card-foreground">
            <div className="mb-2 flex items-center justify-between gap-2">
                <h3 className="text-base font-semibold">{t('title')}</h3>
                <span className="text-xs text-muted-foreground">{tRange(range)}</span>
            </div>

            {total === 0 ? (
                <div className="flex flex-1 items-center justify-center py-10 text-sm text-muted-foreground">{t('noData')}</div>
            ) : (
                <div className="flex flex-1 flex-col items-center gap-4 @md/home:flex-row">
                    <ChartContainer config={{ value: { label: t('title') } }} className="aspect-square h-44 shrink-0">
                        <PieChart>
                            <ChartTooltip
                                cursor={false}
                                content={<ChartTooltipContent hideLabel nameKey="name" formatter={(value, name) => `${name}: ${Number(value).toLocaleString()}`} />}
                            />
                            <Pie data={slices} dataKey="value" nameKey="name" innerRadius="58%" outerRadius="95%" paddingAngle={1} strokeWidth={0}>
                                {slices.map((slice) => <Cell key={slice.name} fill={slice.color} />)}
                            </Pie>
                        </PieChart>
                    </ChartContainer>

                    <ul className="w-full min-w-0 flex-1 space-y-1.5 text-sm">
                        {slices.map((slice) => (
                            <li key={slice.name} className="flex min-w-0 items-center gap-2">
                                <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: slice.color }} />
                                <span className="min-w-0 flex-1 truncate" title={slice.name}>{slice.name}</span>
                                <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{t('requests', { count: slice.value.toLocaleString() })}</span>
                                <span className="w-12 shrink-0 text-right text-xs font-medium tabular-nums">{((slice.value / total) * 100).toFixed(1)}%</span>
                            </li>
                        ))}
                    </ul>
                </div>
            )}
        </section>
    );
}
