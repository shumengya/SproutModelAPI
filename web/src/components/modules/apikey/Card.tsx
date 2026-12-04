import { useState, type ReactNode } from 'react';
import { Check, KeyRound, Pencil, Trash2, X } from 'lucide-react';
import { Area, AreaChart } from 'recharts';
import { toast } from 'sonner';
import { useTranslations } from 'use-intl';
import dayjs from 'dayjs';
import { type APIKey, type APIKeyDaily, type APIKeyUsageFormatted, useDeleteAPIKey, useUpdateAPIKey } from '@/api/apikey';
import { DEFAULT_GROUP_NAME, useGroupList } from '@/api/group';
import { CopyIconButton } from '@/components/common/CopyButton';
import { ChartContainer } from '@/components/ui/chart';
import {
    MorphingDialog,
    MorphingDialogContainer,
    MorphingDialogContent,
    MorphingDialogTrigger,
    useMorphingDialog,
} from '@/components/ui/morphing-dialog';
import { Switch } from '@/components/ui/switch';
import { useNow } from '@/hooks/useNow';
import { cn, formatRelativeTime } from '@/lib/utils';
import { useTheme } from '@/provider/theme';
import { intlLocale, useSettingStore } from '@/stores/setting';
import { APIKeyForm } from './Form';
import { count, money } from './format';

const DAYS = 30;

// maskKey 只露出密钥的头尾, 卡片上不展示完整明文。
const maskKey = (key: string) => (key.length > 14 ? `${key.slice(0, 7)}…${key.slice(-4)}` : key);

type Status = 'active' | 'disabled' | 'expired' | 'exhausted' | 'dailyExhausted';

const STATUS_TONE: Record<Status, string> = {
    active: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
    disabled: 'bg-muted text-muted-foreground',
    expired: 'bg-destructive/12 text-destructive',
    exhausted: 'bg-destructive/12 text-destructive',
    dailyExhausted: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
};

// keyStatus 按后端拦截请求的先后判断密钥此刻能否使用。
function keyStatus(apiKey: APIKey, usage: APIKeyUsageFormatted | undefined, now: number): Status {
    if (!apiKey.enabled) return 'disabled';
    if (apiKey.expire_at && apiKey.expire_at * 1000 < now) return 'expired';
    if (apiKey.max_cost && (usage?.total.total_cost.raw ?? 0) >= apiKey.max_cost) return 'exhausted';
    if (apiKey.daily_max_cost && (usage?.today.total_cost.raw ?? 0) >= apiKey.daily_max_cost) return 'dailyExhausted';
    return 'active';
}

// LimitRow 是一项限制: 已用 / 上限与进度条; 未设上限时只写已用量并标 "不限"。
function LimitRow({ label, used, limit, format }: { label: string; used: number; limit?: number; format: (value: number) => string }) {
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
        </div>
    );
}

// Stat 是卡片上的一项用量数字。
function Stat({ label, value, sub }: { label: string; value: string; sub?: ReactNode }) {
    return (
        <div className="min-w-0 rounded-2xl bg-muted/50 px-3 py-2.5">
            <div className="truncate text-[11px] text-muted-foreground">{label}</div>
            <div className="mt-0.5 truncate text-base font-semibold tabular-nums">{value}</div>
            {sub && <div className="truncate text-[11px] text-muted-foreground tabular-nums">{sub}</div>}
        </div>
    );
}

// EditDialog 在弹窗里编辑密钥, 保存成功后关闭。
function EditDialog({ apiKey }: { apiKey: APIKey }) {
    const t = useTranslations('setting.apiKey');
    const { setIsOpen } = useMorphingDialog();
    const updateAPIKey = useUpdateAPIKey();

    return (
        <APIKeyForm
            apiKey={apiKey}
            isPending={updateAPIKey.isPending}
            submitLabel={t('form.save')}
            onClose={() => setIsOpen(false)}
            onSubmit={(data) => updateAPIKey.mutate({ id: apiKey.id, ...data }, {
                onSuccess: () => {
                    toast.success(t('toast.updateSuccess'));
                    setIsOpen(false);
                },
                onError: (error) => toast.error(t('toast.updateError'), { description: error.message }),
            })}
        />
    );
}

// APIKeyCard 展示单个密钥的状态, 今日与累计用量, 各项限制的占用和近 30 天请求趋势。
export function APIKeyCard({ apiKey, usage, daily }: { apiKey: APIKey; usage?: APIKeyUsageFormatted; daily?: APIKeyDaily[] }) {
    const t = useTranslations('apikey');
    const tToast = useTranslations('setting.apiKey.toast');
    const locale = intlLocale(useSettingStore((state) => state.locale));
    const now = useNow(30000);
    const { data: groups = [] } = useGroupList();
    const updateAPIKey = useUpdateAPIKey();
    const deleteAPIKey = useDeleteAPIKey();
    const [confirmDelete, setConfirmDelete] = useState(false);
    // 订阅主题: 趋势线取 --primary 的实际色值, 切换主题后需重新取色。
    useTheme();

    const status = keyStatus(apiKey, usage, now);
    const groupName = apiKey.group_id === 0 ? DEFAULT_GROUP_NAME : groups.find((g) => g.id === apiKey.group_id)?.name ?? '-';
    const total = usage?.total;
    const today = usage?.today;

    // 后端只返回有请求的日子, 这里补齐 30 个日桶。
    const byDate = new Map((daily ?? []).map((item) => [item.date, item]));
    const start = dayjs().startOf('day').subtract(DAYS - 1, 'day');
    const points = Array.from({ length: DAYS }, (_, index) => {
        const item = byDate.get(start.add(index, 'day').format('YYYYMMDD'));
        return { requests: item ? item.request_success + item.request_failed : 0 };
    });
    const color = getComputedStyle(document.documentElement).getPropertyValue('--primary').trim();

    const expireText = apiKey.expire_at
        ? t('expire', { date: dayjs(apiKey.expire_at * 1000).format('YYYY-MM-DD') })
        : t('neverExpire');
    const lastUsed = usage?.last_used_at ? t('lastUsed', { time: formatRelativeTime(usage.last_used_at, now, locale) }) : t('never');

    const handleEnable = (enabled: boolean) => {
        updateAPIKey.mutate({ ...apiKey, enabled }, {
            onError: (error) => toast.error(tToast('updateError'), { description: error.message }),
        });
    };

    const handleDelete = () => {
        deleteAPIKey.mutate(apiKey.id, {
            onSuccess: () => toast.success(tToast('deleteSuccess')),
            onError: (error) => toast.error(tToast('deleteError'), { description: error.message }),
        });
    };

    return (
        <article className="@container/key flex flex-col gap-4 rounded-3xl border border-border/70 bg-card p-5 text-card-foreground shadow-xs">
            <header className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-primary/12 text-primary">
                        <KeyRound className="size-5" />
                    </span>
                    <div className="min-w-0">
                        <div className="flex min-w-0 items-center gap-2">
                            <h3 className="truncate text-base font-semibold">{apiKey.name}</h3>
                            <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium', STATUS_TONE[status])}>
                                {t(`status.${status}`)}
                            </span>
                        </div>
                        <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                            <span className="shrink-0 rounded-md bg-muted px-1.5 py-px text-[11px]">{groupName}</span>
                            <code className="truncate font-mono text-[11px]">{maskKey(apiKey.api_key)}</code>
                            <CopyIconButton
                                text={apiKey.api_key}
                                className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:text-foreground"
                                copyIconClassName="size-3.5"
                                checkIconClassName="size-3.5"
                            />
                        </div>
                    </div>
                </div>
                <Switch checked={apiKey.enabled} onCheckedChange={handleEnable} disabled={updateAPIKey.isPending} />
            </header>

            <div className="grid grid-cols-2 gap-2 @md/key:grid-cols-4">
                <Stat label={t('usage.todayRequests')} value={count(today?.request_count.raw ?? 0)} sub={today?.request_failed.raw ? t('usage.failed', { count: today.request_failed.raw }) : undefined} />
                <Stat label={t('usage.todayCost')} value={money(today?.total_cost.raw ?? 0)} />
                <Stat
                    label={t('usage.totalRequests')}
                    value={count(total?.request_count.raw ?? 0)}
                    sub={total?.success_rate != null ? t('usage.successRate', { rate: total.success_rate.toFixed(1) }) : undefined}
                />
                <Stat label={t('usage.totalCost')} value={money(total?.total_cost.raw ?? 0)} sub={total ? `${total.total_token.formatted.value}${total.total_token.formatted.unit} Token` : undefined} />
            </div>

            <div className="grid gap-x-6 gap-y-3 @sm/key:grid-cols-2">
                <LimitRow label={t('limit.totalCost')} used={total?.total_cost.raw ?? 0} limit={apiKey.max_cost} format={money} />
                <LimitRow label={t('limit.dailyCost')} used={today?.total_cost.raw ?? 0} limit={apiKey.daily_max_cost} format={money} />
                <LimitRow label={t('limit.concurrency')} used={usage?.inflight ?? 0} limit={apiKey.max_concurrency} format={String} />
                <LimitRow label={t('limit.rpm')} used={usage?.rpm ?? 0} limit={apiKey.rpm_limit} format={String} />
            </div>

            <div>
                <div className="mb-1 text-[11px] text-muted-foreground">{t('trend')}</div>
                <ChartContainer config={{ requests: { label: t('usage.totalRequests') } }} className="aspect-auto h-12 w-full">
                    <AreaChart data={points} margin={{ top: 2, right: 0, left: 0, bottom: 0 }}>
                        <Area type="monotone" dataKey="requests" stroke={color} strokeWidth={1.5} fill={color} fillOpacity={0.15} isAnimationActive={false} />
                    </AreaChart>
                </ChartContainer>
            </div>

            <footer className="mt-auto flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-border/60 pt-3 text-xs text-muted-foreground">
                <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                    <span>{lastUsed}</span>
                    <span>{expireText}</span>
                    <span>{apiKey.supported_models.length > 0 ? t('models', { count: apiKey.supported_models.length }) : t('allModels')}</span>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                    {confirmDelete ? (
                        <>
                            <button type="button" onClick={() => setConfirmDelete(false)} aria-label={t('cancel')} className="flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
                                <X className="size-4" />
                            </button>
                            <button type="button" onClick={handleDelete} disabled={deleteAPIKey.isPending} className="flex h-8 items-center gap-1 rounded-lg bg-destructive px-3 text-xs font-medium text-destructive-foreground transition-opacity hover:opacity-90 disabled:opacity-50">
                                <Check className="size-3.5" />
                                {t('confirmDelete')}
                            </button>
                        </>
                    ) : (
                        <>
                            <MorphingDialog>
                                <MorphingDialogTrigger className="flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
                                    <Pencil className="size-4" />
                                </MorphingDialogTrigger>
                                <MorphingDialogContainer>
                                    <MorphingDialogContent className="relative w-[min(32rem,calc(100vw-2rem))] max-h-[85vh] overflow-y-auto rounded-3xl bg-card p-5 text-card-foreground">
                                        <EditDialog apiKey={apiKey} />
                                    </MorphingDialogContent>
                                </MorphingDialogContainer>
                            </MorphingDialog>
                            <button type="button" onClick={() => setConfirmDelete(true)} aria-label={t('delete')} className="flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive">
                                <Trash2 className="size-4" />
                            </button>
                        </>
                    )}
                </div>
            </footer>
        </article>
    );
}
