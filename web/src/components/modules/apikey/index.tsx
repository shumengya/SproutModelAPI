import { Activity, DollarSign, KeyRound, Loader, Plus, Zap } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'use-intl';
import { useAPIKeyDaily, useAPIKeyList, useAPIKeyUsage, useCreateAPIKey } from '@/api/apikey';
import { buttonVariants } from '@/components/ui/button';
import {
    MorphingDialog,
    MorphingDialogContainer,
    MorphingDialogContent,
    MorphingDialogTrigger,
    useMorphingDialog,
} from '@/components/ui/morphing-dialog';
import { APIKeyCard } from './Card';
import { count, money } from './format';
import { APIKeyForm } from './Form';

// CreateDialog 在弹窗里创建密钥, 成功后关闭。
function CreateDialog() {
    const t = useTranslations('setting.apiKey');
    const { setIsOpen } = useMorphingDialog();
    const createAPIKey = useCreateAPIKey();

    return (
        <APIKeyForm
            isPending={createAPIKey.isPending}
            submitLabel={t('form.create')}
            onClose={() => setIsOpen(false)}
            onSubmit={(data) => createAPIKey.mutate(data, {
                onSuccess: () => {
                    toast.success(t('toast.createSuccess'));
                    setIsOpen(false);
                },
                onError: (error) => toast.error(t('toast.createError'), { description: error.message }),
            })}
        />
    );
}

// APIKeyActions 向稳定顶栏提供新建密钥入口。
export function APIKeyActions() {
    const t = useTranslations('apikey');
    return (
        <MorphingDialog>
            <MorphingDialogTrigger
                aria-label={t('create')}
                className={buttonVariants({
                    variant: 'ghost',
                    size: 'icon',
                    className: 'rounded-xl transition-none hover:bg-transparent text-muted-foreground hover:text-foreground',
                })}
            >
                <Plus className="size-4" />
            </MorphingDialogTrigger>
            <MorphingDialogContainer>
                <MorphingDialogContent className="relative w-[min(32rem,calc(100vw-2rem))] max-h-[85vh] overflow-y-auto rounded-3xl bg-card p-5 text-card-foreground">
                    <CreateDialog />
                </MorphingDialogContent>
            </MorphingDialogContainer>
        </MorphingDialog>
    );
}

// APIKeys 是密钥页正文: 顶部汇总全部密钥的今日用量与当前并发, 下面每个密钥一张卡片。
export function APIKeys() {
    const t = useTranslations('apikey');
    const { data: apiKeys, isLoading } = useAPIKeyList();
    const { data: usages } = useAPIKeyUsage();
    const { data: daily } = useAPIKeyDaily();

    const list = apiKeys ?? [];
    const all = [...(usages?.values() ?? [])];
    const enabled = list.filter((key) => key.enabled).length;
    const summary = [
        { label: t('summary.keys'), value: String(list.length), sub: t('summary.enabledOf', { count: enabled }), icon: KeyRound },
        { label: t('summary.todayRequests'), value: count(all.reduce((sum, item) => sum + item.today.request_count.raw, 0)), icon: Activity },
        { label: t('summary.todayCost'), value: money(all.reduce((sum, item) => sum + item.today.total_cost.raw, 0)), icon: DollarSign },
        {
            label: t('summary.inflight'),
            value: String(all.reduce((sum, item) => sum + item.inflight, 0)),
            sub: t('summary.rpm', { count: all.reduce((sum, item) => sum + item.rpm, 0) }),
            icon: Zap,
        },
    ];

    return (
        <div className="h-full min-h-0 overflow-y-auto overscroll-contain rounded-t-3xl pb-24 md:pb-4">
            <div className="space-y-4">
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
                    {summary.map((item) => (
                        <section key={item.label} className="flex min-w-0 items-center gap-3 rounded-3xl border border-border/70 bg-card p-4 text-card-foreground shadow-xs">
                            <span className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-primary/12 text-primary">
                                <item.icon className="size-5" />
                            </span>
                            <div className="min-w-0">
                                <div className="truncate text-xs text-muted-foreground">{item.label}</div>
                                <div className="truncate text-xl font-semibold tabular-nums">{item.value}</div>
                                {item.sub && <div className="truncate text-[11px] text-muted-foreground">{item.sub}</div>}
                            </div>
                        </section>
                    ))}
                </div>

                {isLoading ? (
                    <div className="flex justify-center py-16 text-muted-foreground"><Loader className="size-5 animate-spin" /></div>
                ) : list.length === 0 ? (
                    <div className="rounded-3xl border border-dashed border-border py-16 text-center text-sm text-muted-foreground">{t('empty')}</div>
                ) : (
                    <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
                        {list.map((apiKey) => (
                            <APIKeyCard key={apiKey.id} apiKey={apiKey} usage={usages?.get(apiKey.id)} daily={daily?.get(apiKey.id)} />
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
}
