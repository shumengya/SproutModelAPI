import { useState } from 'react';
import { useTranslations } from 'use-intl';
import { Loader, Check, X, CalendarDays } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { type APIKey } from '@/api/apikey';
import { DEFAULT_GROUP_NAME, useGroupList } from '@/api/group';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';

function toExpireAt(date: Date, time: string): number {
    const t = /^\d{2}:\d{2}$/.test(time) ? time : '00:00';
    const [hh, mm] = t.split(':').map(Number);
    const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), hh, mm, 0));
    // 返回 Unix 时间戳（秒）
    return Math.floor(d.getTime() / 1000);
}

function parseExpireDate(expireAt?: number): Date | undefined {
    if (!expireAt) return undefined;
    // 从 Unix 时间戳（秒）转换为 Date
    const d = new Date(expireAt * 1000);
    return isNaN(d.getTime()) ? undefined : d;
}

function normalizeHHmm(input: string): string {
    const cleaned = input.replace(/[^\d:]/g, '');
    const parts = cleaned.includes(':') ? cleaned.split(':') : [cleaned.slice(0, 2), cleaned.slice(2, 4)];
    const hh = Math.min(23, Math.max(0, parseInt(parts[0] || '0', 10)));
    const mm = Math.min(59, Math.max(0, parseInt(parts[1] || '0', 10)));
    return `${hh.toString().padStart(2, '0')}:${mm.toString().padStart(2, '0')}`;
}

// normalizeLimitInput 只保留数字 (金额另保留一个小数点和至多 6 位小数)。
function normalizeLimitInput(input: string, decimal: boolean): string {
    if (!decimal) return input.replace(/\D/g, '');
    const cleaned = input.replace(/[^\d.]/g, '');
    const [intPart, ...rest] = cleaned.split('.');
    return rest.length > 0 ? `${intPart}.${rest.join('').slice(0, 6)}` : intPart;
}

export type APIKeyFormData = Omit<APIKey, 'id'>;

// 表单里的数值限制, 分费用与频率两组; 留空即不限, 提交时为 undefined。
const COST_FIELDS = ['five_hour_max_cost', 'daily_max_cost', 'weekly_max_cost', 'monthly_max_cost', 'max_cost'] as const;
const RATE_FIELDS = ['max_concurrency', 'rpm_limit'] as const;
type LimitField = (typeof COST_FIELDS)[number] | (typeof RATE_FIELDS)[number];
const LIMIT_GROUPS: { title: 'costLimits' | 'rateLimits'; fields: readonly LimitField[]; money: boolean }[] = [
    { title: 'costLimits', fields: COST_FIELDS, money: true },
    { title: 'rateLimits', fields: RATE_FIELDS, money: false },
];
const ALL_LIMIT_FIELDS = [...COST_FIELDS, ...RATE_FIELDS];

interface APIKeyFormProps {
    apiKey?: APIKey;
    isPending: boolean;
    submitLabel: string;
    onSubmit: (data: APIKeyFormData) => void;
    onClose: () => void;
}

// APIKeyForm 是创建与编辑 API Key 共用的表单: 名称, 密钥值, 分组与模型, 过期时间以及费用、并发和频率限制。
export function APIKeyForm({ apiKey, isPending, submitLabel, onSubmit, onClose }: APIKeyFormProps) {
    const t = useTranslations('setting');
    const { data: groups = [] } = useGroupList();

    const [form, setForm] = useState<APIKeyFormData>(() => ({
        name: apiKey?.name ?? '',
        api_key: apiKey?.api_key ?? '',
        enabled: apiKey?.enabled ?? true,
        expire_at: apiKey?.expire_at,
        ...Object.fromEntries(ALL_LIMIT_FIELDS.map((field) => [field, apiKey?.[field]])),
        group_id: apiKey?.group_id ?? 0,
        supported_models: apiKey?.supported_models ?? [],
    }));
    // 限制输入框的原始文本, 允许 "1." 这类输入中途的形态。
    const [limitInputs, setLimitInputs] = useState(() => Object.fromEntries(
        ALL_LIMIT_FIELDS.map((field) => [field, apiKey?.[field] ? String(apiKey[field]) : '']),
    ) as Record<LimitField, string>);
    const [expireTime, setExpireTime] = useState(() => {
        if (apiKey?.expire_at) {
            const d = new Date(apiKey.expire_at * 1000);
            if (!isNaN(d.getTime())) {
                return `${d.getUTCHours().toString().padStart(2, '0')}:${d.getUTCMinutes().toString().padStart(2, '0')}`;
            }
        }
        return '00:00';
    });
    const [expireOpen, setExpireOpen] = useState(false);

    // group_id 为 0 表示归属 default 分组, 选择器上按 default 的实际主键显示, 免得出现两个同义选项。
    const defaultGroup = groups.find((g) => g.name === DEFAULT_GROUP_NAME);
    const effectiveGroupId = form.group_id === 0 ? defaultGroup?.id ?? 0 : form.group_id;
    const selectedGroup = groups.find((g) => g.id === effectiveGroupId);
    // 模型白名单只能在所属分组可转发的模型里选; 已勾选但分组里已没有的模型也列出, 以便取消。
    const availableModels = Array.from(new Set([...(selectedGroup?.models ?? []), ...form.supported_models]));
    const supportedModels = new Set(form.supported_models);

    const expireDate = parseExpireDate(form.expire_at);
    const neverExpire = !form.expire_at;

    const expireLabel = neverExpire
        ? t('apiKey.form.neverExpire')
        : expireDate
            ? expireDate.toLocaleDateString()
            : t('apiKey.form.selectDate');

    const updateForm = (updater: Partial<APIKeyFormData>) => {
        setForm((prev) => ({ ...prev, ...updater }));
    };

    const handleLimitChange = (field: LimitField, money: boolean, value: string) => {
        const normalized = normalizeLimitInput(value, money);
        setLimitInputs((prev) => ({ ...prev, [field]: normalized }));
        const num = money ? parseFloat(normalized) : parseInt(normalized, 10);
        updateForm({ [field]: Number.isFinite(num) && num > 0 ? num : undefined });
    };

    const handleSelectDate = (d: Date | undefined) => {
        if (d) {
            updateForm({ expire_at: toExpireAt(d, expireTime) });
            setExpireOpen(false);
        } else {
            updateForm({ expire_at: undefined });
        }
    };

    const handleTimeBlur = () => {
        if (!expireDate) return;
        const normalized = normalizeHHmm(expireTime);
        setExpireTime(normalized);
        updateForm({ expire_at: toExpireAt(expireDate, normalized) });
    };

    const handleToggleNeverExpire = () => {
        if (neverExpire) {
            updateForm({ expire_at: toExpireAt(new Date(), expireTime) });
        } else {
            updateForm({ expire_at: undefined });
            setExpireOpen(false);
        }
    };

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        if (!form.name.trim()) return;
        onSubmit(form);
    };

    return (
        <form onSubmit={handleSubmit} className="grid gap-3">
            <div className="grid gap-3 sm:grid-cols-2">
                <label className="grid gap-1 text-xs text-muted-foreground">
                    {t('apiKey.form.name')}
                    <Input
                        type="text"
                        value={form.name}
                        onChange={(e) => updateForm({ name: e.target.value })}
                        className="h-9 text-sm rounded-xl"
                        disabled={isPending}
                        required
                    />
                </label>

                <label className="grid gap-1 text-xs text-muted-foreground">
                    {t('apiKey.form.value')}
                    <Input
                        type="text"
                        value={form.api_key}
                        onChange={(e) => updateForm({ api_key: e.target.value })}
                        placeholder={t('apiKey.form.valuePlaceholder')}
                        className="h-9 text-sm rounded-xl"
                        disabled={isPending}
                    />
                </label>
            </div>

            {/* 费用与频率两组限制, 留空即不限。 */}
            {LIMIT_GROUPS.map(({ title, fields, money }) => (
                <div key={title} className="grid gap-1.5">
                    <div className="text-xs text-muted-foreground">{t(`apiKey.form.${title}`)}</div>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                        {fields.map((field) => (
                            <label key={field} className="grid gap-1 text-[11px] text-muted-foreground">
                                {t(`apiKey.form.limit.${field}`)}
                                <div className="relative">
                                    {money && <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">$</span>}
                                    <Input
                                        type="text"
                                        inputMode={money ? 'decimal' : 'numeric'}
                                        placeholder={t('apiKey.form.unlimited')}
                                        value={limitInputs[field]}
                                        onChange={(e) => handleLimitChange(field, money, e.target.value)}
                                        className={cn('h-9 text-sm rounded-xl', money && 'pl-7')}
                                        disabled={isPending}
                                    />
                                </div>
                            </label>
                        ))}
                    </div>
                    {money && <div className="text-[11px] text-muted-foreground/80">{t('apiKey.form.cycleHint')}</div>}
                </div>
            ))}

            <div className="grid gap-1 text-xs text-muted-foreground">
                {t('apiKey.form.expireAt')}
                <div className="flex items-center gap-2 relative">
                    <Popover
                        open={expireOpen && !neverExpire}
                        onOpenChange={setExpireOpen}
                    >
                        <PopoverTrigger asChild>
                            <button
                                type="button"
                                disabled={isPending || neverExpire}
                                className="h-9 flex-1 flex items-center justify-between gap-2 rounded-xl border border-border bg-muted/20 px-3 text-sm text-foreground transition-colors hover:bg-muted/30 disabled:opacity-50"
                            >
                                <span className="truncate">{expireLabel}</span>
                                <CalendarDays className="size-4 text-muted-foreground" />
                            </button>
                        </PopoverTrigger>
                        <PopoverContent
                            align="start"
                            side="bottom"
                            sideOffset={8}
                            className="w-fit rounded-2xl border border-border/60 shadow-xl overflow-hidden bg-card p-0"
                        >
                            <Calendar
                                mode="single"
                                selected={expireDate}
                                onSelect={handleSelectDate}
                                disabled={isPending}
                                classNames={{ today: '' }}
                            />
                        </PopoverContent>
                    </Popover>

                    <Input
                        type="text"
                        value={expireTime}
                        onChange={(e) => setExpireTime(e.target.value.replace(/[^\d:]/g, '').slice(0, 5))}
                        onBlur={handleTimeBlur}
                        className="h-9 w-[92px] text-sm rounded-xl"
                        disabled={isPending || neverExpire || !expireDate}
                        inputMode="numeric"
                        placeholder="HH:mm"
                    />

                    <button
                        type="button"
                        onClick={handleToggleNeverExpire}
                        disabled={isPending}
                        aria-pressed={neverExpire}
                        className={cn(
                            'h-9 px-3 rounded-xl border text-sm transition-colors whitespace-nowrap shrink-0',
                            neverExpire
                                ? 'bg-primary text-primary-foreground border-primary/30'
                                : 'border-border bg-muted/20 text-foreground hover:bg-muted/30',
                            isPending && 'opacity-50 cursor-not-allowed'
                        )}
                    >
                        {t('apiKey.form.neverExpire')}
                    </button>
                </div>
            </div>

            <div className="grid gap-1 text-xs text-muted-foreground">
                {t('apiKey.form.group')}
                <Select
                    value={effectiveGroupId ? String(effectiveGroupId) : undefined}
                    onValueChange={(value) => {
                        const next = groups.find((g) => g.id === Number(value));
                        // 换分组后白名单只保留新分组里仍有的模型, 否则会留下永远匹配不到的条目。
                        updateForm({
                            group_id: Number(value),
                            supported_models: form.supported_models.filter((m) => next?.models.includes(m)),
                        });
                    }}
                    disabled={isPending}
                >
                    <SelectTrigger className="h-9 w-full rounded-xl text-sm text-foreground">
                        <SelectValue placeholder={t('apiKey.form.groupPlaceholder')} />
                    </SelectTrigger>
                    <SelectContent className="rounded-xl">
                        {groups.map((g) => (
                            <SelectItem key={g.id} value={String(g.id)} className="rounded-lg">
                                {g.name}
                                <span className="ml-2 text-xs text-muted-foreground">{t('apiKey.form.groupModelCount', { count: g.models.length })}</span>
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            </div>

            <div className="grid gap-1">
                <div className="text-xs text-muted-foreground">{t('apiKey.form.supportedModels')}</div>
                <div className="max-h-32 overflow-auto rounded-xl bg-muted/30 p-2">
                    {availableModels.length === 0 ? (
                        <div className="text-xs text-muted-foreground py-2 text-center">
                            {t('apiKey.form.noModels')}
                        </div>
                    ) : (
                        <div className="flex flex-wrap gap-2">
                            {availableModels.map((m) => {
                                const checked = supportedModels.has(m);
                                return (
                                    <button
                                        key={m}
                                        type="button"
                                        disabled={isPending}
                                        onClick={() => updateForm({
                                            supported_models: checked
                                                ? form.supported_models.filter((name) => name !== m)
                                                : [...form.supported_models, m],
                                        })}
                                        className="text-left disabled:opacity-50"
                                    >
                                        <Badge
                                            variant={checked ? 'default' : 'outline'}
                                            className={cn(
                                                'cursor-pointer select-none',
                                                !checked && 'bg-background/40 hover:bg-background/70'
                                            )}
                                        >
                                            {m}
                                        </Badge>
                                    </button>
                                );
                            })}
                        </div>
                    )}
                </div>
                <div className="text-[11px] text-muted-foreground/80">{t('apiKey.form.modelsHint')}</div>
            </div>

            <div className="flex items-center justify-between pt-1">
                <span className="text-xs text-muted-foreground">{t('apiKey.form.enabled')}</span>
                <Switch
                    checked={form.enabled ?? true}
                    onCheckedChange={(checked) => updateForm({ enabled: checked })}
                    disabled={isPending}
                />
            </div>

            <div className="flex gap-2 pt-2 mt-1">
                <button
                    type="button"
                    onClick={onClose}
                    disabled={isPending}
                    className="flex-1 h-9 flex items-center justify-center gap-1.5 rounded-xl bg-muted text-muted-foreground text-sm font-medium transition-all hover:bg-muted/80 active:scale-[0.98] disabled:opacity-50"
                >
                    <X className="size-4" />
                    {t('apiKey.form.cancel')}
                </button>
                <button
                    type="submit"
                    disabled={isPending || !form.name.trim()}
                    className="flex-1 h-9 flex items-center justify-center gap-1.5 rounded-xl bg-primary text-primary-foreground text-sm font-medium transition-all hover:bg-primary/90 active:scale-[0.98] disabled:opacity-50"
                >
                    {isPending ? <Loader className="size-4 animate-spin" /> : <Check className="size-4" />}
                    {submitLabel}
                </button>
            </div>
        </form>
    );
}
