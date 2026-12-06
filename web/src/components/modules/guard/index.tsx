import { useState } from 'react';
import { Ban, Check, Loader, Pencil, Plus, Replace, ShieldAlert, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'use-intl';
import { type PromptRule, useCreatePromptRule, useDeletePromptRule, usePromptRuleList, useUpdatePromptRule } from '@/api/prompt';
import { buttonVariants } from '@/components/ui/button';
import {
    MorphingDialog,
    MorphingDialogContainer,
    MorphingDialogContent,
    MorphingDialogTrigger,
    useMorphingDialog,
} from '@/components/ui/morphing-dialog';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import { PromptRuleForm } from './Form';

const DIALOG_CLASS = 'relative w-[min(32rem,calc(100vw-2rem))] max-h-[85vh] overflow-y-auto rounded-3xl bg-card p-5 text-card-foreground';

function CreateDialog() {
    const t = useTranslations('guard');
    const { setIsOpen } = useMorphingDialog();
    const createRule = useCreatePromptRule();

    return (
        <PromptRuleForm
            isPending={createRule.isPending}
            submitLabel={t('form.create')}
            onClose={() => setIsOpen(false)}
            onSubmit={(data) => createRule.mutate(data, {
                onSuccess: () => {
                    toast.success(t('toast.createSuccess'));
                    setIsOpen(false);
                },
                onError: (error) => toast.error(t('toast.createError'), { description: error.message }),
            })}
        />
    );
}

function EditDialog({ rule }: { rule: PromptRule }) {
    const t = useTranslations('guard');
    const { setIsOpen } = useMorphingDialog();
    const updateRule = useUpdatePromptRule();

    return (
        <PromptRuleForm
            rule={rule}
            isPending={updateRule.isPending}
            submitLabel={t('form.save')}
            onClose={() => setIsOpen(false)}
            onSubmit={(data) => updateRule.mutate({ id: rule.id, ...data }, {
                onSuccess: () => {
                    toast.success(t('toast.updateSuccess'));
                    setIsOpen(false);
                },
                onError: (error) => toast.error(t('toast.updateError'), { description: error.message }),
            })}
        />
    );
}

// GuardActions 向稳定顶栏提供新建规则入口。
export function GuardActions() {
    return (
        <MorphingDialog>
            <MorphingDialogTrigger
                className={buttonVariants({
                    variant: 'ghost',
                    size: 'icon',
                    className: 'rounded-xl transition-none hover:bg-transparent text-muted-foreground hover:text-foreground',
                })}
            >
                <Plus className="size-4" />
            </MorphingDialogTrigger>
            <MorphingDialogContainer>
                <MorphingDialogContent dismissOnClickOutside={false} className={DIALOG_CLASS}>
                    <CreateDialog />
                </MorphingDialogContent>
            </MorphingDialogContainer>
        </MorphingDialog>
    );
}

function RuleRow({ rule }: { rule: PromptRule }) {
    const t = useTranslations('guard');
    const updateRule = useUpdatePromptRule();
    const deleteRule = useDeletePromptRule();
    const [confirmDelete, setConfirmDelete] = useState(false);
    const blocking = rule.action === 'block';
    const Icon = blocking ? Ban : Replace;

    return (
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-4 py-3.5 transition-colors hover:bg-muted/30">
            <div className="flex min-w-0 items-center gap-3">
                <span className={cn(
                    'flex size-9 shrink-0 items-center justify-center rounded-xl max-sm:hidden',
                    blocking ? 'bg-destructive/12 text-destructive' : 'bg-amber-500/12 text-amber-600',
                )}>
                    <Icon className="size-4" />
                </span>
                <div className="min-w-0">
                    <div className="flex min-w-0 items-center gap-2">
                        <span className={cn('truncate text-sm font-semibold', !rule.enabled && 'text-muted-foreground')}>
                            {rule.name || rule.keyword}
                        </span>
                        <span className={cn(
                            'shrink-0 rounded-md px-1.5 py-px text-[11px] font-medium',
                            blocking ? 'bg-destructive/12 text-destructive' : 'bg-amber-500/12 text-amber-600',
                        )}>
                            {t(`action.${rule.action}`)}
                        </span>
                    </div>
                    <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                        <code className="truncate font-mono text-[11px]">{rule.keyword}</code>
                        {!blocking && (
                            <>
                                <span className="shrink-0">→</span>
                                <code className="truncate font-mono text-[11px]">{rule.replacement || t('row.removed')}</code>
                            </>
                        )}
                    </div>
                </div>
            </div>

            <div className="flex items-center justify-end gap-1">
                {confirmDelete ? (
                    <>
                        <button type="button" onClick={() => setConfirmDelete(false)} aria-label={t('cancel')} className="flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
                            <X className="size-4" />
                        </button>
                        <button
                            type="button"
                            disabled={deleteRule.isPending}
                            onClick={() => deleteRule.mutate(rule.id, {
                                onSuccess: () => toast.success(t('toast.deleteSuccess')),
                                onError: (error) => toast.error(t('toast.deleteError'), { description: error.message }),
                            })}
                            className="flex h-8 items-center gap-1 rounded-lg bg-destructive px-3 text-xs font-medium text-destructive-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
                        >
                            <Check className="size-3.5" />
                            {t('confirmDelete')}
                        </button>
                    </>
                ) : (
                    <>
                        <Switch
                            checked={rule.enabled}
                            disabled={updateRule.isPending}
                            onCheckedChange={(enabled) => updateRule.mutate({ ...rule, enabled }, {
                                onError: (error) => toast.error(t('toast.updateError'), { description: error.message }),
                            })}
                            className="mr-1"
                        />
                        <MorphingDialog>
                            <MorphingDialogTrigger className="flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
                                <Pencil className="size-4" />
                            </MorphingDialogTrigger>
                            <MorphingDialogContainer>
                                <MorphingDialogContent dismissOnClickOutside={false} className={DIALOG_CLASS}>
                                    <EditDialog rule={rule} />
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

// Guard 是提示词拦截页: 顶部说明匹配方式, 下面每条规则一行。
export function Guard() {
    const t = useTranslations('guard');
    const { data: rules, isLoading } = usePromptRuleList();
    const list = rules ?? [];

    return (
        <div className="h-full min-h-0 overflow-y-auto overscroll-contain rounded-t-3xl pb-24 md:pb-4">
            <div className="space-y-4">
                <section className="flex items-start gap-3 rounded-3xl border border-border/70 bg-card p-4 text-card-foreground shadow-xs">
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-primary/12 text-primary">
                        <ShieldAlert className="size-5" />
                    </span>
                    <div className="min-w-0 space-y-1 text-sm">
                        <div className="font-semibold">{t('intro.title')}</div>
                        <p className="text-xs leading-relaxed text-muted-foreground">{t('intro.body')}</p>
                    </div>
                </section>

                {isLoading ? (
                    <div className="flex justify-center py-16 text-muted-foreground"><Loader className="size-5 animate-spin" /></div>
                ) : list.length === 0 ? (
                    <div className="rounded-3xl border border-dashed border-border py-16 text-center text-sm text-muted-foreground">{t('empty')}</div>
                ) : (
                    <div className="divide-y divide-border/60 overflow-hidden rounded-3xl border border-border/70 bg-card text-card-foreground shadow-xs">
                        {list.map((rule) => <RuleRow key={rule.id} rule={rule} />)}
                    </div>
                )}
            </div>
        </div>
    );
}
