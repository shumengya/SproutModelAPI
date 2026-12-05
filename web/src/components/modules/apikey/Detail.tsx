import type { ReactNode } from 'react';
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from 'recharts';
import { useTranslations } from 'use-intl';
import dayjs from 'dayjs';
import { type APIKey, type APIKeyDaily, type APIKeyUsageFormatted } from '@/api/apikey';
import { ChartContainer, ChartTooltip, ChartTooltipContent } from '@/components/ui/chart';
import { CopyIconButton } from '@/components/common/CopyButton';
import { useNow } from '@/hooks/useNow';
import { cn, formatLatency, formatRelativeTime } from '@/lib/utils';
import { useTheme } from '@/provider/theme';
import { intlLocale, useSettingStore } from '@/stores/setting';
import { count, money, type KeyStatus } from './format';
import { APIKeyManage } from './Manage';
import { StatusBadge } from './status';

const DAYS = 30;

// QuotaRow 是一项限制: 已用 / 上限、进度条与重置时间; 未设上限时只写已用量并标 "不限"。
export function QuotaRow({ label, used, limit, format, hint }: {
    label: string;
    used: number;
    limit?: number;
    format: (value: number) => string;
    hint?: string;
}) {
    const t = useTranslations('apikey.limit');
    const ratio = limit ? Math.min(used / limit, 1) : 0;
    const tone = ratio >= 0.9 ? 'bg-destructive' : ratio >= 0.7 ? 'bg-amber-500' : 'bg-primary';

    return (
        <div className="min-w-0">
            <div className="flex items-baseline justify-between gap-2 text-xs">
                <span className="truncate text-muted-foreground">{label}</span>
                <span className="shrink-0 tabular-nums">
                    <span className="font-medium">{format(used)}</span>
                    <span className="text-muted-foreground"> / {limit ? format(limit) : t('unlimited')}</span>
                </span>
            </div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted">
                {limit ? <div className={cn('h-full rounded-full transition-[width]', tone)} style={{ width: `${ratio * 100}%` }} /> : null}
            </div>
            {hint && <div className="mt-1 text-[11px] text-muted-foreground">{hint}</div>}
        </div>
    );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: ReactNode }) {
    return (
        <div className="min-w-0 rounded-2xl bg-muted/50 px-3 py-2.5">
            <div className="truncate text-[11px] text-muted-foreground">{label}</div>
            <div className="mt-0.5 truncate text-base font-semibold tabular-nums">{value}</div>
            {sub && <div className="truncate text-[11px] text-muted-foreground tabular-nums">{sub}</div>}
        </div>
    );
}

// APIKeyDetail 是密钥详情弹窗的正文: 用量, 五个费用周期与两项频率限制的占用, 近 30 天趋势和其余属性。
export function APIKeyDetail({ apiKey, status, groupName, usage, daily }: {
    apiKey: APIKey;
    status: KeyStatus;
    groupName: string;
    usage?: APIKeyUsageFormatted;
    daily?: APIKeyDaily[];
}) {
    const t = useTranslations('apikey');
    const locale = intlLocale(useSettingStore((state) => state.locale));
    const now = useNow(30000);
    // 订阅主题: 趋势图取 --primary 的实际色值, 切换主题后需重新取色。
    useTheme();

    const total = usage?.total;
    const today = usage?.today;
    const quota = usage?.quota;
    const resetHint = (resetAt?: number) => (resetAt ? t('resetAt', { time: formatRelativeTime(resetAt, now, locale) }) : undefined);

    // 后端只返回有请求的日子, 这里补齐 30 个日桶。
    const byDate = new Map((daily ?? []).map((item) => [item.date, item]));
    const start = dayjs().startOf('day').subtract(DAYS - 1, 'day');
    const points = Array.from({ length: DAYS }, (_, index) => {
        const date = start.add(index, 'day');
        const item = byDate.get(date.format('YYYYMMDD'));
        return { date: date.format('MM/DD'), requests: item ? item.request_success + item.request_failed : 0 };
    });
    const color = getComputedStyle(document.documentElement).getPropertyValue('--primary').trim();

    return (
        <div className="grid gap-5">
            <header className="min-w-0 pr-8">
                <div className="flex min-w-0 items-center gap-2">
                    <h3 className="truncate text-lg font-semibold">{apiKey.name}</h3>
                    <StatusBadge status={status} />
                </div>
                <div className="mt-1 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                    <span className="shrink-0 rounded-md bg-muted px-1.5 py-px text-[11px]">{groupName}</span>
                    <code className="truncate font-mono text-[11px]">{apiKey.api_key}</code>
                    <CopyIconButton
                        text={apiKey.api_key}
                        className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:text-foreground"
                        copyIconClassName="size-3.5"
                        checkIconClassName="size-3.5"
                    />
                </div>
            </header>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <Stat label={t('usage.todayRequests')} value={count(today?.request_count.raw ?? 0)} sub={today?.request_failed.raw ? t('usage.failed', { count: today.request_failed.raw }) : undefined} />
                <Stat label={t('usage.todayCost')} value={money(today?.total_cost.raw ?? 0)} />
                <Stat
                    label={t('usage.totalRequests')}
                    value={count(total?.request_count.raw ?? 0)}
                    sub={total?.success_rate != null ? t('usage.successRate', { rate: total.success_rate.toFixed(1) }) : undefined}
                />
                <Stat label={t('usage.totalCost')} value={money(total?.total_cost.raw ?? 0)} sub={total ? `${total.total_token.formatted.value}${total.total_token.formatted.unit} Token` : undefined} />
            </div>

            <section className="grid gap-3">
                <h4 className="text-xs font-semibold text-muted-foreground">{t('quotaTitle')}</h4>
                <div className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
                    <QuotaRow
                        label={t('limit.fiveHour')}
                        used={quota?.five_hour_cost ?? 0}
                        limit={apiKey.five_hour_max_cost}
                        format={money}
                        hint={quota?.five_hour_reset_at ? resetHint(quota.five_hour_reset_at) : t('windowIdle')}
                    />
                    <QuotaRow label={t('limit.dailyCost')} used={quota?.day_cost ?? 0} limit={apiKey.daily_max_cost} format={money} hint={resetHint(quota?.day_reset_at) ?? t('cycleIdle')} />
                    <QuotaRow label={t('limit.weeklyCost')} used={quota?.week_cost ?? 0} limit={apiKey.weekly_max_cost} format={money} hint={resetHint(quota?.week_reset_at) ?? t('cycleIdle')} />
                    <QuotaRow label={t('limit.monthlyCost')} used={quota?.month_cost ?? 0} limit={apiKey.monthly_max_cost} format={money} hint={resetHint(quota?.month_reset_at) ?? t('cycleIdle')} />
                    <QuotaRow label={t('limit.totalCost')} used={quota?.total_cost ?? 0} limit={apiKey.max_cost} format={money} hint={t('neverReset')} />
                </div>
                <h4 className="mt-1 text-xs font-semibold text-muted-foreground">{t('rateTitle')}</h4>
                <div className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
                    <QuotaRow label={t('limit.concurrency')} used={usage?.inflight ?? 0} limit={apiKey.max_concurrency} format={String} />
                    <QuotaRow label={t('limit.rpm')} used={usage?.rpm ?? 0} limit={apiKey.rpm_limit} format={String} />
                </div>
            </section>

            <section>
                <h4 className="mb-2 text-xs font-semibold text-muted-foreground">{t('trend')}</h4>
                <ChartContainer config={{ requests: { label: t('usage.totalRequests') } }} className="aspect-auto h-36 w-full">
                    <AreaChart data={points} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} />
                        <XAxis dataKey="date" tickLine={false} axisLine={false} minTickGap={24} />
                        <YAxis tickLine={false} axisLine={false} width={32} allowDecimals={false} />
                        <ChartTooltip cursor={false} content={<ChartTooltipContent indicator="line" />} />
                        <Area type="monotone" dataKey="requests" stroke={color} strokeWidth={2} fill={color} fillOpacity={0.15} />
                    </AreaChart>
                </ChartContainer>
            </section>

            <dl className="grid grid-cols-2 gap-x-6 gap-y-2 border-t border-border/60 pt-4 text-xs sm:grid-cols-3">
                {[
                    [t('info.lastUsed'), usage?.last_used_at ? formatRelativeTime(usage.last_used_at, now, locale) : t('never')],
                    [t('info.expire'), apiKey.expire_at ? dayjs(apiKey.expire_at * 1000).format('YYYY-MM-DD HH:mm') : t('neverExpire')],
                    [t('info.models'), apiKey.supported_models.length > 0 ? apiKey.supported_models.join(', ') : t('allModels')],
                    [t('info.avgLatency'), formatLatency(total?.avg_latency ?? null)],
                    [t('info.ttft'), formatLatency(total?.avg_ttft ?? null)],
                    [t('info.tokens'), total ? `↓ ${total.input_token.formatted.value}${total.input_token.formatted.unit} ↑ ${total.output_token.formatted.value}${total.output_token.formatted.unit}` : '-'],
                ].map(([label, value]) => (
                    <div key={label} className="min-w-0">
                        <dt className="text-muted-foreground">{label}</dt>
                        <dd className="mt-0.5 truncate font-medium" title={value}>{value}</dd>
                    </div>
                ))}
            </dl>

            <APIKeyManage apiKey={apiKey} />
        </div>
    );
}
