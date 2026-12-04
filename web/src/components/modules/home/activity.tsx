import { Fragment, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslations } from 'use-intl';
import dayjs from 'dayjs';
import { useStatsDaily, type StatsDailyFormatted } from '@/api/stats';
import { CalendarDays } from 'lucide-react';
import { intlLocale, useSettingStore } from '@/stores/setting';
import { Section } from './section';

// 热力图上的一天。
interface ActivityDay {
    dateStr: string; // YYYYMMDD, 同时用作格子的 key 和提示的日期来源。
    formatted: StatsDailyFormatted | null; // 当日统计, 无数据为 null。
}

// 网格共 54 列, 每列一周, 自周日起; 列宽与行高 0.875rem, 间距 0.25rem。
const WEEKS = 54;

// level 把当天请求数映射到 0-4 五档深浅, 0 为无请求。
const level = (count: number, max: number) => (max > 0 ? Math.min(4, Math.ceil((count * 4) / max)) : 0);

// cellStyle 是某一档的格子颜色, 热力图与图例共用。
const cellStyle = (value: number) => ({
    backgroundColor: value === 0 ? 'var(--muted)' : 'var(--primary)',
    opacity: value === 0 ? 1 : value / 4,
});

// Activity 以一年的日历热力图展示每日请求量, 悬浮某天时显示当日统计。
// 上方标月份, 左侧标星期, 下方是年度合计与深浅图例, 版式同 GitHub 的贡献图。
export function Activity() {
    const { data: stats, maxRequestCount } = useStatsDaily();
    const t = useTranslations('home.activity');
    const locale = intlLocale(useSettingStore((state) => state.locale));
    const scrollRef = useRef<HTMLDivElement>(null); // 横向滚动容器, 用于贴右和判断两端。
    // 悬浮提示的内容与位置; 关闭时先转为不可见再移除, 以走完淡出过渡。
    const [tooltip, setTooltip] = useState<ActivityDay & { x: number; y: number; visible: boolean } | null>(null);
    const [edges, setEdges] = useState({ atStart: true, atEnd: true }); // 横向滚动是否已抵达两端。

    // 自本周向前推 53 周的周日起逐日铺满 54 列; 今天之后的日期为 null, 只占位不渲染格子。
    // 378 次 dayjs 运算加建表, 只应随统计数据变化重算。
    const { days, months, weekdays, yearTotal } = useMemo(() => {
        const byDate = new Map((stats ?? []).map((stat) => [stat.date, stat]));
        const today = dayjs();
        const start = today.subtract(today.day() + (WEEKS - 1) * 7, 'day');
        const monthFormat = new Intl.DateTimeFormat(locale, { month: 'short' });
        const weekdayFormat = new Intl.DateTimeFormat(locale, { weekday: 'short' });

        const days: (ActivityDay | null)[] = [];
        // 月份标在该月 1 号所在的那一列; 最后两列放不下文字, 不标。
        const months: { column: number; label: string }[] = [];
        let yearTotal = 0;
        for (let index = 0; index < WEEKS * 7; index++) {
            const date = start.add(index, 'day');
            if (date.isAfter(today, 'day')) {
                days.push(null);
                continue;
            }
            const dateStr = date.format('YYYYMMDD');
            const formatted = byDate.get(dateStr) ?? null;
            days.push({ dateStr, formatted });
            yearTotal += formatted?.request_count.raw ?? 0;
            const column = Math.floor(index / 7);
            if (date.date() === 1 && column < WEEKS - 2) months.push({ column, label: monthFormat.format(date.toDate()) });
        }
        // 与 GitHub 一样只标一、三、五, 七行都标会挤在一起。
        const weekdays = Array.from({ length: 7 }, (_, row) => (row % 2 === 1 ? weekdayFormat.format(start.add(row, 'day').toDate()) : ''));
        return { days: stats ? days : [], months, weekdays, yearTotal };
    }, [stats, locale]);

    // 记录横向滚动是否已抵达两端, 供遮罩判断淡化哪一侧。
    const checkScroll = () => {
        const node = scrollRef.current;
        if (!node) return;
        setEdges({
            atStart: node.scrollLeft <= 1,
            atEnd: Math.abs(node.scrollWidth - node.clientWidth - node.scrollLeft) <= 1,
        });
    };

    // 默认停在最右侧, 露出最近的日期; 窗口尺寸变化后重新贴右。
    // 赋值 scrollLeft 会触发 scroll 事件, 边缘状态由 onScroll 更新, 此处无需重复计算。
    useLayoutEffect(() => {
        const scrollToRight = () => {
            if (!scrollRef.current) return;
            scrollRef.current.scrollLeft = scrollRef.current.scrollWidth;
        };
        scrollToRight();
        window.addEventListener('resize', scrollToRight);
        return () => window.removeEventListener('resize', scrollToRight);
    }, [days]);

    // 网格与悬浮状态无关: 悬浮会重渲染本组件, 但不应重建这 378 个节点。
    // 格子也不各自挂监听, 由网格统一委托, data-index 即回查 days 的下标。
    // 星期, 月份与格子同在一张网格里逐项定位: 第一列是星期, 第一行是月份, 格子列宽随卡片伸缩并保持正方形,
    // 宽屏铺满整张卡片, 窄到每格不足 0.625rem 时改为横向滚动。
    const grid = useMemo(() => (
        <div
            className="grid gap-[3px]"
            style={{ gridTemplateColumns: `auto repeat(${WEEKS}, minmax(0.625rem, 1fr))` }}
            onMouseOver={(event) => {
                const target = event.target as HTMLElement;
                const index = target.dataset.index;
                const day = index === undefined ? null : days[Number(index)];
                if (!day) return;
                const rect = target.getBoundingClientRect();
                setTooltip({ ...day, x: rect.left + rect.width / 2, y: rect.top, visible: true });
            }}
        >
            {/* 月份文字从所在列起向右溢出, 不撑宽列。 */}
            {months.map(({ column, label }) => (
                <span
                    key={`month-${column}`}
                    className="whitespace-nowrap pb-1 text-[11px] leading-4 text-muted-foreground"
                    style={{ gridColumnStart: column + 2, gridRowStart: 1 }}
                >
                    {label}
                </span>
            ))}
            {weekdays.map((label, row) => (
                <span
                    key={`weekday-${row}`}
                    className="flex items-center whitespace-nowrap pr-1.5 text-[11px] leading-none text-muted-foreground"
                    style={{ gridColumnStart: 1, gridRowStart: row + 2 }}
                >
                    {label}
                </span>
            ))}
            {days.map((day, index) => {
                if (!day) return null;
                return (
                    <div
                        key={day.dateStr}
                        data-index={index}
                        className="aspect-square cursor-pointer rounded-[3px] transition-transform hover:scale-125"
                        style={{
                            gridColumnStart: Math.floor(index / 7) + 2,
                            gridRowStart: (index % 7) + 2,
                            ...cellStyle(level(day.formatted?.request_count.raw ?? 0, maxRequestCount)),
                        }}
                    />
                );
            })}
        </div>
    ), [days, months, weekdays, maxRequestCount]);

    // 遮罩只淡化仍可继续滚动的那一侧, 两端都到头则不淡化。
    const maskImage = edges.atStart && edges.atEnd
        ? 'none'
        : `linear-gradient(to right, ${[
            edges.atStart ? 'black 0' : 'transparent, rgba(0,0,0,0) 10px, black 40px',
            edges.atEnd ? 'black 100%' : 'black calc(100% - 40px), rgba(0,0,0,0) calc(100% - 10px), transparent',
        ].join(', ')})`;

    return (
        <Section
            title={t('title')}
            icon={CalendarDays}
            actions={(
                <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
                    <span className="mr-1">{t('less')}</span>
                    {[0, 1, 2, 3, 4].map((value) => (
                        <span key={value} className="size-2.5 rounded-[3px]" style={cellStyle(value)} />
                    ))}
                    <span className="ml-1">{t('more')}</span>
                </div>
            )}
        >
            <div
                ref={scrollRef}
                onScroll={checkScroll}
                onMouseLeave={() => setTooltip((prev) => prev && { ...prev, visible: false })}
                className="overflow-x-auto"
                style={{ maskImage, WebkitMaskImage: maskImage }}
            >
                {grid}
            </div>
            <p className="mt-3 text-xs text-muted-foreground">{t('summary', { count: yearTotal.toLocaleString() })}</p>

            {tooltip && createPortal(
                <div
                    className={`fixed z-50 w-fit min-w-max text-sm bg-background text-foreground border rounded-3xl p-3 transition-opacity duration-500 pointer-events-none ${tooltip.visible ? 'opacity-100' : 'opacity-0'}`}
                    style={{
                        left: tooltip.x,
                        top: tooltip.y,
                        // 贴视口边缘时翻转方向, 避免提示溢出屏幕。
                        transform: `translate(${tooltip.x < 200 ? '10%' : tooltip.x > window.innerWidth - 200 ? '-110%' : '-50%'}, ${tooltip.y < window.innerHeight / 2 ? '15%' : '-105%'})`,
                    }}
                >
                    <div className="space-y-2">
                        <p className="font-semibold text-foreground">
                            {`${tooltip.dateStr.slice(0, 4)}-${tooltip.dateStr.slice(4, 6)}-${tooltip.dateStr.slice(6, 8)}`}
                        </p>
                        {tooltip.formatted ? (
                            <div className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 items-center text-muted-foreground">
                                {([
                                    ['requestCount', tooltip.formatted.request_count],
                                    ['failed', tooltip.formatted.request_failed],
                                    ['waitTime', tooltip.formatted.wait_time],
                                    ['totalToken', tooltip.formatted.total_token],
                                    ['totalCost', tooltip.formatted.total_cost],
                                ] as const).map(([labelKey, metric]) => (
                                    <Fragment key={labelKey}>
                                        <span className="wrap-break-word">{t(labelKey)}</span>
                                        <span className="text-foreground font-medium text-right">
                                            {metric.formatted.value}{metric.formatted.unit}
                                        </span>
                                    </Fragment>
                                ))}
                                {tooltip.formatted.success_rate !== null && (
                                    <>
                                        <span>{t('successRate')}</span>
                                        <span className="text-foreground font-medium text-right">{tooltip.formatted.success_rate.toFixed(1)}%</span>
                                    </>
                                )}
                            </div>
                        ) : (
                            <p className="text-muted-foreground">{t('noData')}</p>
                        )}
                    </div>
                </div>,
                document.body
            )}
        </Section>
    );
}
