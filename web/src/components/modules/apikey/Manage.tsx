import { useState } from 'react';
import { RefreshCw, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'use-intl';
import { type APIKey, type QuotaScope, useRegenerateAPIKey, useResetAPIKeyQuota } from '@/api/apikey';
import { cn } from '@/lib/utils';
import { intlLocale, useSettingStore } from '@/stores/setting';

// 档位逐级包含, 与后端 op.APIKeyResetQuota 一致: 清零某一档时连同排在它前面的档位一起清零。
const SCOPES: { scope: QuotaScope; label: 'limit.fiveHour' | 'limit.dailyCost' | 'limit.weeklyCost' | 'limit.monthlyCost' | 'limit.totalCost' }[] = [
    { scope: 'five_hour', label: 'limit.fiveHour' },
    { scope: 'daily', label: 'limit.dailyCost' },
    { scope: 'weekly', label: 'limit.weeklyCost' },
    { scope: 'monthly', label: 'limit.monthlyCost' },
    { scope: 'all', label: 'limit.totalCost' },
];

function ConfirmBar({ text, confirm, pending, onConfirm, onCancel }: { text: string; confirm: string; pending: boolean; onConfirm: () => void; onCancel: () => void }) {
    const t = useTranslations('apikey');
    return (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-destructive/8 px-3.5 py-2.5 text-xs">
            <span className="min-w-0 flex-1 text-foreground">{text}</span>
            <button type="button" onClick={onCancel} className="rounded-lg px-2.5 py-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">{t('cancel')}</button>
            <button
                type="button"
                onClick={onConfirm}
                disabled={pending}
                className="rounded-lg bg-destructive px-2.5 py-1.5 font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-60"
            >
                {confirm}
            </button>
        </div>
    );
}

// APIKeyManage 是详情弹窗底部的管理区: 分档清零额度、重新生成密钥值, 两者都要二次确认。
export function APIKeyManage({ apiKey }: { apiKey: APIKey }) {
    const t = useTranslations('apikey');
    const locale = intlLocale(useSettingStore((state) => state.locale));
    const resetQuota = useResetAPIKeyQuota();
    const regenerate = useRegenerateAPIKey();
    const [scope, setScope] = useState<QuotaScope | null>(null);
    const [confirmRegenerate, setConfirmRegenerate] = useState(false);

    const level = SCOPES.findIndex((item) => item.scope === scope);
    const covered = new Intl.ListFormat(locale).format(SCOPES.slice(0, level + 1).map((item) => t(item.label)));

    return (
        <section className="grid gap-4 border-t border-border/60 pt-4">
            <h4 className="text-xs font-semibold text-muted-foreground">{t('manage.title')}</h4>

            <div className="grid gap-2">
                <div className="flex items-center gap-1.5 text-sm font-medium"><RotateCcw className="size-3.5" />{t('manage.resetQuota')}</div>
                <p className="text-[11px] leading-relaxed text-muted-foreground">{t('manage.resetHint')}</p>
                <div role="group" aria-label={t('manage.resetQuota')} className="flex flex-wrap gap-1.5">
                    {SCOPES.map((item, i) => (
                        <button
                            key={item.scope}
                            type="button"
                            onClick={() => setScope(item.scope)}
                            aria-pressed={scope === item.scope}
                            className={cn(
                                'rounded-xl border px-3 py-1.5 text-xs transition-colors',
                                // 选中某一档时, 被连带清零的小档位也一起高亮。
                                scope && i <= level ? 'border-destructive/40 bg-destructive/8 text-destructive' : 'border-border hover:bg-muted',
                            )}
                        >
                            {item.scope === 'all' ? t('manage.all') : t(item.label)}
                        </button>
                    ))}
                </div>
                {scope && (
                    <ConfirmBar
                        text={t('manage.resetConfirm', { items: covered })}
                        confirm={t('manage.confirmReset')}
                        pending={resetQuota.isPending}
                        onCancel={() => setScope(null)}
                        onConfirm={() => resetQuota.mutate({ id: apiKey.id, scope }, {
                            onSuccess: () => {
                                toast.success(t('manage.resetSuccess', { items: covered }));
                                setScope(null);
                            },
                            onError: (error) => toast.error(t('manage.resetError'), { description: error.message }),
                        })}
                    />
                )}
            </div>

            <div className="grid gap-2">
                <div className="flex items-center gap-1.5 text-sm font-medium"><RefreshCw className="size-3.5" />{t('manage.regenerate')}</div>
                <p className="text-[11px] leading-relaxed text-muted-foreground">{t('manage.regenerateHint')}</p>
                {confirmRegenerate ? (
                    <ConfirmBar
                        text={t('manage.regenerateConfirm')}
                        confirm={t('manage.confirmRegenerate')}
                        pending={regenerate.isPending}
                        onCancel={() => setConfirmRegenerate(false)}
                        onConfirm={() => regenerate.mutate(apiKey.id, {
                            onSuccess: () => {
                                toast.success(t('manage.regenerateSuccess'));
                                setConfirmRegenerate(false);
                            },
                            onError: (error) => toast.error(t('manage.regenerateError'), { description: error.message }),
                        })}
                    />
                ) : (
                    <button type="button" onClick={() => setConfirmRegenerate(true)} className="w-fit rounded-xl border border-border px-3 py-1.5 text-xs transition-colors hover:bg-muted">
                        {t('manage.regenerate')}
                    </button>
                )}
            </div>
        </section>
    );
}
