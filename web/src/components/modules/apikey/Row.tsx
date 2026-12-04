import { useState } from 'react';
import { Check, KeyRound, PanelRightOpen, Pencil, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'use-intl';
import { type APIKey, type APIKeyDaily, type APIKeyUsageFormatted, useDeleteAPIKey, useUpdateAPIKey } from '@/api/apikey';
import { DEFAULT_GROUP_NAME, useGroupList } from '@/api/group';
import { CopyIconButton } from '@/components/common/CopyButton';
import {
    MorphingDialog,
    MorphingDialogClose,
    MorphingDialogContainer,
    MorphingDialogContent,
    MorphingDialogTrigger,
    useMorphingDialog,
} from '@/components/ui/morphing-dialog';
import { Switch } from '@/components/ui/switch';
import { useNow } from '@/hooks/useNow';
import { cn, formatRelativeTime } from '@/lib/utils';
import { intlLocale, useSettingStore } from '@/stores/setting';
import { APIKeyDetail } from './Detail';
import { APIKeyForm } from './Form';
import { count, keyStatus, maskKey, money, quotaLimits } from './format';
import { StatusBadge } from './status';

const DIALOG_CLASS = 'relative w-[min(40rem,calc(100vw-2rem))] max-h-[85vh] overflow-y-auto rounded-3xl bg-card p-5 text-card-foreground';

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

// APIKeyRow 是密钥列表的一行: 名称与状态, 今日与累计用量, 最紧的一项额度, 以及启停、详细、编辑和删除。
export function APIKeyRow({ apiKey, usage, daily }: { apiKey: APIKey; usage?: APIKeyUsageFormatted; daily?: APIKeyDaily[] }) {
    const t = useTranslations('apikey');
    const tToast = useTranslations('setting.apiKey.toast');
    const locale = intlLocale(useSettingStore((state) => state.locale));
    const now = useNow(30000);
    const { data: groups = [] } = useGroupList();
    const updateAPIKey = useUpdateAPIKey();
    const deleteAPIKey = useDeleteAPIKey();
    const [confirmDelete, setConfirmDelete] = useState(false);

    const status = keyStatus(apiKey, usage, now);
    const groupName = apiKey.group_id === 0 ? DEFAULT_GROUP_NAME : groups.find((g) => g.id === apiKey.group_id)?.name ?? '-';
    const tightest = quotaLimits(apiKey, usage)[0];
    const ratio = tightest ? Math.min(tightest.used / tightest.limit, 1) : 0;
    const fmt = tightest?.money ? money : String;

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
        // 宽屏一行五列; 窄屏首行是名称与操作, 次行是今日, 累计与额度三列。
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-3 px-4 py-3.5 transition-colors hover:bg-muted/30 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.4fr)_auto]">
            {/* 名称, 状态, 分组与打码的密钥 */}
            <div className="flex min-w-0 items-center gap-3">
                {/* 手机上首行要并排放操作按钮, 省掉图标给名称留宽度。 */}
                <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/12 text-primary max-sm:hidden">
                    <KeyRound className="size-4" />
                </span>
                <div className="min-w-0">
                    <div className="flex min-w-0 items-center gap-2">
                        <span className="truncate text-sm font-semibold">{apiKey.name}</span>
                        <StatusBadge status={status} />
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

            <div className="contents max-lg:col-span-2 max-lg:row-start-2 max-lg:grid max-lg:grid-cols-3 max-lg:gap-3">
                <div className="min-w-0">
                    <div className="text-[11px] text-muted-foreground">{t('row.today')}</div>
                    <div className="truncate text-sm font-medium tabular-nums">
                        {count(usage?.today.request_count.raw ?? 0)}
                        <span className="mx-1 text-muted-foreground/50">·</span>
                        {money(usage?.today.total_cost.raw ?? 0)}
                    </div>
                </div>
                <div className="min-w-0">
                    <div className="text-[11px] text-muted-foreground">{t('row.total')}</div>
                    <div className="truncate text-sm font-medium tabular-nums">
                        {count(usage?.total.request_count.raw ?? 0)}
                        <span className="mx-1 text-muted-foreground/50">·</span>
                        {money(usage?.total.total_cost.raw ?? 0)}
                    </div>
                </div>
                <div className="min-w-0">
                    {tightest ? (
                        <>
                            <div className="flex items-baseline justify-between gap-2 text-[11px]">
                                <span className="truncate text-muted-foreground">{t(`limit.${tightest.key}`)}</span>
                                <span className="shrink-0 tabular-nums"><span className="font-medium">{fmt(tightest.used)}</span><span className="text-muted-foreground"> / {fmt(tightest.limit)}</span></span>
                            </div>
                            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
                                <div
                                    className={cn('h-full rounded-full', ratio >= 0.9 ? 'bg-destructive' : ratio >= 0.7 ? 'bg-amber-500' : 'bg-primary')}
                                    style={{ width: `${ratio * 100}%` }}
                                />
                            </div>
                            {tightest.resetAt ? (
                                <div className="mt-0.5 truncate text-[10px] text-muted-foreground">{t('resetAt', { time: formatRelativeTime(tightest.resetAt, now, locale) })}</div>
                            ) : null}
                        </>
                    ) : (
                        <>
                            <div className="text-[11px] text-muted-foreground">{t('row.quota')}</div>
                            <div className="text-sm text-muted-foreground">{t('row.noLimit')}</div>
                        </>
                    )}
                </div>
            </div>

            {/* 操作 */}
            <div className="flex items-center justify-end gap-1 max-lg:col-start-2 max-lg:row-start-1">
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
                        <Switch checked={apiKey.enabled} onCheckedChange={handleEnable} disabled={updateAPIKey.isPending} className="mr-1" />
                        <MorphingDialog>
                            <MorphingDialogTrigger className="flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-primary transition-colors hover:bg-primary/10">
                                <PanelRightOpen className="size-3.5" />
                                <span className="max-sm:hidden">{t('detail')}</span>
                            </MorphingDialogTrigger>
                            <MorphingDialogContainer>
                                <MorphingDialogContent className={DIALOG_CLASS}>
                                    <MorphingDialogClose className="right-4 top-4 text-muted-foreground hover:text-foreground"><X className="size-5" /></MorphingDialogClose>
                                    <APIKeyDetail apiKey={apiKey} status={status} groupName={groupName} usage={usage} daily={daily} />
                                </MorphingDialogContent>
                            </MorphingDialogContainer>
                        </MorphingDialog>
                        <MorphingDialog>
                            <MorphingDialogTrigger className="flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
                                <Pencil className="size-4" />
                            </MorphingDialogTrigger>
                            <MorphingDialogContainer>
                                <MorphingDialogContent className={DIALOG_CLASS}>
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
        </div>
    );
}
