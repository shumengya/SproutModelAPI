import { useState } from 'react';
import { useTranslations } from 'use-intl';
import { Ban, Check, Loader, Replace, X } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { type PromptRule, type PromptRuleAction, type PromptRuleFormData } from '@/api/prompt';
import { cn } from '@/lib/utils';

const ACTIONS: { value: PromptRuleAction; icon: typeof Ban }[] = [
    { value: 'block', icon: Ban },
    { value: 'replace', icon: Replace },
];

interface PromptRuleFormProps {
    rule?: PromptRule;
    isPending: boolean;
    submitLabel: string;
    onSubmit: (data: PromptRuleFormData) => void;
    onClose: () => void;
}

// PromptRuleForm 是新建与编辑拦截规则共用的表单。
export function PromptRuleForm({ rule, isPending, submitLabel, onSubmit, onClose }: PromptRuleFormProps) {
    const t = useTranslations('guard');
    const [form, setForm] = useState<PromptRuleFormData>(() => ({
        name: rule?.name ?? '',
        keyword: rule?.keyword ?? '',
        action: rule?.action ?? 'block',
        replacement: rule?.replacement ?? '',
        enabled: rule?.enabled ?? true,
    }));
    const update = (patch: Partial<PromptRuleFormData>) => setForm((prev) => ({ ...prev, ...patch }));

    return (
        <form
            onSubmit={(e) => {
                e.preventDefault();
                onSubmit(form);
            }}
            className="grid gap-3"
        >
            <div className="text-base font-semibold">{rule ? t('form.editTitle') : t('form.createTitle')}</div>

            <label className="grid gap-1 text-xs text-muted-foreground">
                {t('form.name')}
                <Input
                    type="text"
                    value={form.name}
                    onChange={(e) => update({ name: e.target.value })}
                    placeholder={t('form.namePlaceholder')}
                    className="h-9 rounded-xl text-sm"
                    disabled={isPending}
                />
            </label>

            <label className="grid gap-1 text-xs text-muted-foreground">
                {t('form.keyword')}
                <textarea
                    value={form.keyword}
                    onChange={(e) => update({ keyword: e.target.value })}
                    placeholder={t('form.keywordPlaceholder')}
                    className="min-h-20 w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    disabled={isPending}
                    required
                />
                <span className="text-[11px] text-muted-foreground/80">{t('form.keywordHint')}</span>
            </label>

            <div className="grid gap-1 text-xs text-muted-foreground">
                {t('form.action')}
                <div className="grid grid-cols-2 gap-2">
                    {ACTIONS.map(({ value, icon: Icon }) => (
                        <button
                            key={value}
                            type="button"
                            disabled={isPending}
                            aria-pressed={form.action === value}
                            onClick={() => update({ action: value })}
                            className={cn(
                                'flex flex-col items-start gap-0.5 rounded-xl border px-3 py-2 text-left transition-colors disabled:opacity-50',
                                form.action === value
                                    ? 'border-primary/40 bg-primary/10 text-foreground'
                                    : 'border-border bg-muted/20 text-foreground hover:bg-muted/30',
                            )}
                        >
                            <span className="flex items-center gap-1.5 text-sm font-medium">
                                <Icon className="size-4" />
                                {t(`action.${value}`)}
                            </span>
                            <span className="text-[11px] text-muted-foreground">{t(`action.${value}Hint`)}</span>
                        </button>
                    ))}
                </div>
            </div>

            {form.action === 'replace' && (
                <label className="grid gap-1 text-xs text-muted-foreground">
                    {t('form.replacement')}
                    <textarea
                        value={form.replacement}
                        onChange={(e) => update({ replacement: e.target.value })}
                        placeholder={t('form.replacementPlaceholder')}
                        className="min-h-16 w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        disabled={isPending}
                    />
                </label>
            )}

            <div className="flex items-center justify-between pt-1">
                <span className="text-xs text-muted-foreground">{t('form.enabled')}</span>
                <Switch checked={form.enabled} onCheckedChange={(checked) => update({ enabled: checked })} disabled={isPending} />
            </div>

            <div className="mt-1 flex gap-2 pt-2">
                <button
                    type="button"
                    onClick={onClose}
                    disabled={isPending}
                    className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl bg-muted text-sm font-medium text-muted-foreground transition-all hover:bg-muted/80 active:scale-[0.98] disabled:opacity-50"
                >
                    <X className="size-4" />
                    {t('form.cancel')}
                </button>
                <button
                    type="submit"
                    disabled={isPending || !form.keyword.trim()}
                    className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl bg-primary text-sm font-medium text-primary-foreground transition-all hover:bg-primary/90 active:scale-[0.98] disabled:opacity-50"
                >
                    {isPending ? <Loader className="size-4 animate-spin" /> : <Check className="size-4" />}
                    {submitLabel}
                </button>
            </div>
        </form>
    );
}
