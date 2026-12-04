import {
    MorphingDialog,
    MorphingDialogTrigger,
    MorphingDialogContainer,
    MorphingDialogContent,
    MorphingDialogDescription,
} from '@/components/ui/morphing-dialog';
import { AnimatePresence, motion } from 'motion/react';
import { CheckCircle2, Clock, DollarSign, FileText, Gauge, Layers, MessageSquare, XCircle } from 'lucide-react';
import { type ChannelStatsFormatted, useEnableChannel } from '@/api/channel';
import { usePageActionsStore } from '@/components/common/PageActions';
import { ChannelStats } from './Stats';
import { ProtocolBadges } from '@/components/common/ProtocolBadges';
import { ChannelForm } from './Form';
import { ChannelIcon } from './IconPicker';
import { useTranslations } from 'use-intl';
import { Tooltip, TooltipTrigger, TooltipContent } from '@/components/ui/tooltip';
import { Switch } from '@/components/ui/switch';
import { toast } from 'sonner';
import { useState } from 'react';
import { cn, formatLatency, formatRelativeTime, latencyTone } from '@/lib/utils';
import { useNow } from '@/hooks/useNow';
import { intlLocale, useSettingStore } from '@/stores/setting';

type Formatted = { raw: number; formatted: { value: string; unit: string } };

// shortCount 把计数写成短文本: 千以下显示整数, 格式化后的 "9.00" 次读起来别扭。
const shortCount = (metric: Formatted) => (metric.raw < 1000 ? String(metric.raw) : `${metric.formatted.value}${metric.formatted.unit}`);

// shortCost 把费用写成短文本: 不足 1 分钱按两位小数会显示成 0.00, 看着像没计费, 改显示四位。
const shortCost = (metric: Formatted) => (metric.raw > 0 && metric.raw < 0.01
    ? `${metric.raw.toFixed(4)}$`
    : `${metric.formatted.value}${metric.formatted.unit}`);

// Card 展示单个渠道的概览; 名称, 启停与统计都在同一条统计查询里, 整份配置只在点开编辑时另取。
export function Card({ channel }: { channel: ChannelStatsFormatted }) {
    const t = useTranslations('channel.card');
    // 布局是渠道页共享的视图选项, 直接取用而不由列表层层传入。
    const layout = usePageActionsStore((state) => state.layouts.channel || 'grid');
    const enableChannel = useEnableChannel();
    // 弹窗默认展示统计, 编辑入口在统计视图的头部; 关闭后下次打开仍回到统计, 故点卡片时复位。
    const [openInEditing, setOpenInEditing] = useState(false);
    const metrics = channel.formatted;
    const today = channel.today;
    const locale = intlLocale(useSettingStore((state) => state.locale));
    const now = useNow(30000);
    const lastUsed = channel.last_used_at > 0 ? formatRelativeTime(channel.last_used_at, now, locale) : t('never');
    // 全部失败的渠道耗时只是报错有多快, 显示成绿色的几毫秒会误导, 没有成功请求时不给响应时间。
    const latency = metrics.request_success.raw > 0 ? metrics.avg_latency : null;
    const rate = metrics.success_rate;
    const rateTone = rate === null ? '' : rate >= 99 ? 'text-emerald-500' : rate >= 90 ? 'text-amber-500' : 'text-destructive';

    // 列表布局的统计项, 缺少 unit 时只显示数值
    const listMetrics: { icon: React.ReactNode; label: string; value: string | number; unit?: string }[] = [
        { icon: <MessageSquare className="size-4 shrink-0 text-primary" />, label: t('requestCount'), value: metrics.request_count.formatted.value, unit: metrics.request_count.formatted.unit },
        { icon: <Layers className="size-4 shrink-0 text-primary" />, label: t('model'), value: channel.models.length },
        { icon: <CheckCircle2 className="size-4 shrink-0 text-emerald-500" />, label: t('successRequests'), value: metrics.request_success.formatted.value },
        { icon: <XCircle className="size-4 shrink-0 text-destructive" />, label: t('failedRequests'), value: metrics.request_failed.formatted.value },
        { icon: <FileText className="size-4 shrink-0 text-primary" />, label: t('totalToken'), value: metrics.total_token.formatted.value, unit: metrics.total_token.formatted.unit },
        { icon: <DollarSign className="size-4 shrink-0 text-primary" />, label: t('totalCost'), value: metrics.total_cost.formatted.value, unit: metrics.total_cost.formatted.unit },
    ];

    // 网格布局的统计项挤在一行, 名称只放悬停提示; 请求次数不足千次时显示整数, 格式化后的 9.00 次读起来别扭。
    const requestCount = metrics.request_count;
    const gridMetrics = [
        {
            icon: <MessageSquare className="size-3.5 shrink-0 text-primary" />,
            label: t('requestCount'),
            value: requestCount.raw < 1000 ? String(requestCount.raw) : requestCount.formatted.value,
            unit: requestCount.raw < 1000 ? '' : requestCount.formatted.unit,
        },
        { icon: <FileText className="size-3.5 shrink-0 text-primary" />, label: t('totalToken'), ...metrics.total_token.formatted },
        // 不足 1 分钱的成本按两位小数会显示成 0.00, 看着像没计费, 改显示四位。
        {
            icon: <DollarSign className="size-3.5 shrink-0 text-primary" />,
            label: t('totalCost'),
            ...metrics.total_cost.formatted,
            ...(metrics.total_cost.raw > 0 && metrics.total_cost.raw < 0.01 && { value: metrics.total_cost.raw.toFixed(4), unit: '$' }),
        },
    ];

    const handleEnableChange = (checked: boolean) => {
        enableChannel.mutate(
            { id: channel.channel_id, enabled: checked },
            {
                onSuccess: () => {
                    toast.success(checked ? t('toast.enabled') : t('toast.disabled'));
                },
                onError: (error) => {
                    toast.error(error.message);
                },
            }
        );
    };

    return (
        <MorphingDialog>
            <MorphingDialogTrigger className="w-full">
                <article
                    onClickCapture={() => setOpenInEditing(false)}
                    className="flex flex-col gap-4 rounded-3xl border border-border bg-card text-card-foreground p-4"
                >
                    <header className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                            <ChannelIcon icon={channel.icon} name={channel.channel_name} className="size-7" />
                            <Tooltip>
                                <TooltipTrigger asChild>
                                    <h3 className="text-lg font-bold truncate min-w-0">{channel.channel_name}</h3>
                                </TooltipTrigger>
                                <TooltipContent key={channel.channel_name} side="top" sideOffset={10} align="center">
                                    {channel.channel_name}
                                </TooltipContent>
                            </Tooltip>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                            <Switch
                                checked={channel.enabled}
                                onCheckedChange={handleEnableChange}
                                disabled={enableChannel.isPending}
                                onClick={(e) => e.stopPropagation()}
                            />
                        </div>
                    </header>

                    {/* 协议取自渠道全部授权的并集, 即转发时真正会用到的协议, 而非表单里填了路径的协议。 */}
                    <ProtocolBadges protocols={channel.protocols} emptyText={t('noProtocol')} className="-mt-2" />

                    {layout === 'list' ? (
                        <dl className="grid grid-cols-2 gap-2 lg:grid-cols-6">
                            {listMetrics.map(({ icon, label, value, unit }) => (
                                <div key={label} className="rounded-2xl border border-border/70 bg-background/80 p-2">
                                    <dt className="mb-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                                        {icon}
                                        <span className="truncate">{label}</span>
                                    </dt>
                                    <dd className="text-right text-xl font-bold">
                                        {value}
                                        {unit && <span className="ml-1 text-xs font-normal text-muted-foreground">{unit}</span>}
                                    </dd>
                                </div>
                            ))}
                        </dl>
                    ) : (
                        <dl className="flex items-center justify-between gap-2 rounded-2xl border border-border/70 bg-background/80 px-3 py-2">
                            {gridMetrics.map(({ icon, label, value, unit }) => (
                                <div key={label} title={label} className="flex min-w-0 items-center gap-1">
                                    <dt className="shrink-0">
                                        {icon}
                                        <span className="sr-only">{label}</span>
                                    </dt>
                                    <dd className="truncate text-sm font-bold tabular-nums">
                                        {value}
                                        {unit && <span className="ml-0.5 text-xs font-normal text-muted-foreground">{unit}</span>}
                                    </dd>
                                </div>
                            ))}
                        </dl>
                    )}

                    {/* 次要信息: 最后使用, 成功率与平均响应时间 (按 500ms / 1s / 2s 着色), 以及今日统计。 */}
                    <div className="-mt-2 flex flex-col gap-1 px-1 text-xs text-muted-foreground tabular-nums">
                        <div className="flex items-center justify-between gap-2">
                            <span
                                className="flex min-w-0 items-center gap-1"
                                title={channel.last_used_at > 0 ? `${t('lastUsed')} ${new Date(channel.last_used_at * 1000).toLocaleString(locale)}` : undefined}
                            >
                                <Clock className="size-3.5 shrink-0" />
                                <span className="truncate">{lastUsed}</span>
                            </span>
                            <span className="flex shrink-0 items-center gap-3">
                                <span className="flex items-center gap-1" title={t('successRate')}>
                                    <CheckCircle2 className={cn('size-3.5', rateTone || 'text-emerald-500')} />
                                    <span className={rateTone}>{rate === null ? '-' : `${rate.toFixed(1)}%`}</span>
                                </span>
                                <span className={cn('flex items-center gap-1 font-medium', latencyTone(latency))} title={t('avgLatency')}>
                                    <Gauge className="size-3.5" />
                                    {formatLatency(latency)}
                                </span>
                            </span>
                        </div>
                        <div className="flex min-w-0 items-center gap-1.5">
                            <span className="shrink-0 rounded bg-muted px-1.5 text-[11px] leading-4 text-foreground/80">{t('today')}</span>
                            <span className="truncate">
                                {shortCount(today.request_count)}
                                {' · '}
                                {shortCount(today.total_token)}
                                {' · '}
                                {shortCost(today.total_cost)}
                            </span>
                            {today.request_failed.raw > 0 && (
                                <span className="ml-auto shrink-0 text-destructive">{t('todayFailed', { count: shortCount(today.request_failed) })}</span>
                            )}
                        </div>
                    </div>
                </article>
            </MorphingDialogTrigger>

            <MorphingDialogContainer>
                <MorphingDialogContent
                    dismissOnClickOutside={!openInEditing}
                    className="relative w-full md:max-w-3xl h-fit bg-card text-card-foreground p-4 rounded-3xl overflow-hidden"
                >
                    {/* 高度固定在外层, 与表单自带的高度取同一值: 切换时两者同高, 弹窗才不会随内容缩放。
                        两个视图绝对定位重叠, 退场与入场同时进行: 串行会在两段动画之间留出谁都不在的空档。
                        重叠期间旧视图 pointer-events-none, 否则正在淡出的那份还能挡住点击。
                        位移方向表达前进与后退: 进编辑时表单自右侧推入, 返回统计时反向。 */}
                    <MorphingDialogDescription className="relative h-[min(29rem,calc(100vh-10rem))]">
                        <AnimatePresence initial={false}>
                            {openInEditing ? (
                                <motion.div
                                    key="form"
                                    initial={{ opacity: 0, x: 20 }}
                                    animate={{ opacity: 1, x: 0 }}
                                    exit={{ opacity: 0, x: 20, pointerEvents: 'none' }}
                                    transition={{ type: 'spring', stiffness: 500, damping: 40 }}
                                    className="absolute inset-0"
                                >
                                    <ChannelForm
                                        channelId={channel.channel_id}
                                        onBack={() => setOpenInEditing(false)}
                                    />
                                </motion.div>
                            ) : (
                                <motion.div
                                    key="stats"
                                    initial={{ opacity: 0, x: -20 }}
                                    animate={{ opacity: 1, x: 0 }}
                                    exit={{ opacity: 0, x: -20, pointerEvents: 'none' }}
                                    transition={{ type: 'spring', stiffness: 500, damping: 40 }}
                                    className="absolute inset-0 overflow-y-auto overscroll-contain"
                                >
                                    <ChannelStats
                                        channel={channel}
                                        onEdit={() => setOpenInEditing(true)}
                                    />
                                </motion.div>
                            )}
                        </AnimatePresence>
                    </MorphingDialogDescription>
                </MorphingDialogContent>
            </MorphingDialogContainer>
        </MorphingDialog>
    );
}
