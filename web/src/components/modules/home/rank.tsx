import type { ComponentType } from 'react';
import { Bot, Radio, TrendingUp } from 'lucide-react';
import { cn, formatShortCount } from '@/lib/utils';
import { Section } from './section';
import { useTranslations } from 'use-intl';
import { useChannelStats } from '@/api/channel';
import { useHomeViewStore, type MetricKey } from './store';
import { MetricTabs } from './metric-tabs';
import type { StatsMetricsFormatted } from '@/api/stats';

// 榜单只展示这几项, 渠道可直接复用 api/channel 已算好的 formatted。
type RankMetrics = Pick<
    StatsMetricsFormatted,
    'total_cost' | 'total_token' | 'request_count' | 'request_success' | 'request_failed'
>;

// 榜单中的一个条目, 渠道和模型共用。
interface RankItem {
    id: string;
    name: string; // 渠道榜为渠道名, 模型榜为模型名。
    channelName?: string; // 仅模型榜有值; 有值则 name 是模型名, 模糊渠道名时只糊此项。
    formatted: RankMetrics;
}

// 前三名的序号底色: 金, 银, 铜。
const MEDALS = [
    'bg-amber-400/20 text-amber-700 dark:text-amber-300',
    'bg-slate-400/20 text-slate-600 dark:text-slate-300',
    'bg-orange-400/20 text-orange-700 dark:text-orange-300',
];

const text = ({ value, unit }: { value: string; unit: string }) => `${value}${unit}`;

// RankCard 渲染单个排行榜: 标题, 维度切换和榜单列表。
function RankCard({
    title,
    icon,
    items,
    sortMode,
    onSortModeChange,
    hideChannelName,
}: {
    title: string;
    icon: ComponentType<{ className?: string }>;
    items: RankItem[];
    sortMode: MetricKey;
    onSortModeChange: (value: MetricKey) => void;
    hideChannelName?: boolean;
}) {
    const t = useTranslations('home.rank');
    const sortField = sortMode === 'cost' ? 'total_cost' : sortMode === 'count' ? 'request_count' : 'total_token';
    const ranked = [...items].sort((a, b) => b.formatted[sortField].raw - a.formatted[sortField].raw);

    const top = ranked[0]?.formatted[sortField].raw ?? 0;

    return (
        <Section title={title} icon={icon} actions={<MetricTabs value={sortMode} onChange={onSortModeChange} />}>
            {ranked.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-8 text-muted-foreground">
                    <TrendingUp className="mb-3 size-12 opacity-30" />
                    <p className="text-sm">{t('noData')}</p>
                </div>
            ) : (
                <ol className="-mx-2 max-h-[22rem] space-y-1 overflow-y-auto">
                    {ranked.map((item, index) => {
                        const successCount = item.formatted.request_success.raw;
                        const totalCount = successCount + item.formatted.request_failed.raw;
                        const share = top > 0 ? (item.formatted[sortField].raw / top) * 100 : 0;

                        return (
                            <li key={item.id} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-2xl px-2 py-2.5 transition-colors hover:bg-muted/50">
                                <span className={cn('flex size-7 items-center justify-center rounded-lg text-xs font-bold tabular-nums', MEDALS[index] ?? 'bg-muted text-muted-foreground')}>
                                    {index + 1}
                                </span>

                                <div className="min-w-0">
                                    <p className={cn('truncate text-sm font-medium', hideChannelName && !item.channelName && 'select-none blur-[3px]')}>
                                        {item.name}
                                    </p>
                                    <div className="mt-1 flex min-w-0 items-center gap-2">
                                        {/* 条长按本榜第一名的比例画, 一眼看出差距。 */}
                                        <div className="h-1 w-full max-w-40 overflow-hidden rounded-full bg-muted">
                                            <div className="h-full rounded-full bg-primary/70" style={{ width: `${share}%` }} />
                                        </div>
                                        {item.channelName && (
                                            <span className={cn('shrink-0 truncate text-[11px] text-muted-foreground', hideChannelName && 'select-none blur-[3px]')}>
                                                {item.channelName}
                                            </span>
                                        )}
                                        {sortMode === 'count' && (
                                            <span className="shrink-0 text-[11px] text-muted-foreground">
                                                {t('successRate')} {(totalCount > 0 ? (successCount / totalCount) * 100 : 0).toFixed(1)}%
                                            </span>
                                        )}
                                    </div>
                                </div>

                                {sortMode === 'count' ? (
                                    <span className="flex items-center gap-1 text-sm font-semibold tabular-nums">
                                        <span className="text-accent">{text(formatShortCount(successCount))}</span>
                                        <span className="font-light text-muted-foreground/40">/</span>
                                        <span className="text-destructive">{text(formatShortCount(item.formatted.request_failed.raw))}</span>
                                    </span>
                                ) : (
                                    <span className="text-sm font-semibold tabular-nums">
                                        {item.formatted[sortField].formatted.value}
                                        <span className="ml-0.5 text-xs font-normal text-muted-foreground">{item.formatted[sortField].formatted.unit}</span>
                                    </span>
                                )}
                            </li>
                        );
                    })}
                </ol>
            )}
        </Section>
    );
}

// Rank 并列渠道榜和模型榜, 两榜各自独立排序。
export function Rank() {
    const { data: channelStats } = useChannelStats();
    const t = useTranslations('home.rank');
    const channelSortMode = useHomeViewStore((state) => state.channelRankSortMode);
    const setChannelSortMode = useHomeViewStore((state) => state.setChannelRankSortMode);
    const modelSortMode = useHomeViewStore((state) => state.modelRankSortMode);
    const setModelSortMode = useHomeViewStore((state) => state.setModelRankSortMode);
    const isChannelNameHidden = useHomeViewStore((state) => state.isChannelNameHidden);

    const channelItems: RankItem[] = (channelStats ?? []).map((channel) => ({
        id: `channel-${channel.channel_id}`,
        name: channel.channel_name,
        formatted: channel.formatted,
    }));

    const modelItems: RankItem[] = (channelStats ?? []).flatMap((channel) =>
        channel.models.map((channelModel) => ({
            id: `model-${channelModel.model_id}`,
            name: channelModel.model_name,
            channelName: channel.channel_name,
            formatted: channelModel.formatted,
        }))
    );

    return (
        <div className="grid grid-cols-1 @3xl/home:grid-cols-2 gap-4">
            <RankCard
                title={t('channel')}
                icon={Radio}
                items={channelItems}
                sortMode={channelSortMode}
                onSortModeChange={setChannelSortMode}
                hideChannelName={isChannelNameHidden}
            />
            <RankCard
                title={t('model')}
                icon={Bot}
                items={modelItems}
                sortMode={modelSortMode}
                onSortModeChange={setModelSortMode}
                hideChannelName={isChannelNameHidden}
            />
        </div>
    );
}
