import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Pencil, Trash2, ArrowDownToLine, ArrowUpFromLine } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { useTranslations } from 'use-intl';
import { useUpdateModel, useDeleteModel, type LLMInfo } from '@/api/model';
import { getModelIcon } from '@/lib/model-icons';
import { toast } from 'sonner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { ModelDeleteOverlay, ModelEditOverlay } from './ItemOverlays';
import { cn } from '@/lib/utils';
import { createPortal } from 'react-dom';

interface ModelItemProps {
    model: LLMInfo;
    layout?: 'grid' | 'list';
    channels: string[]; // 提供该模型 (按对外名称) 的渠道名称, 未定价时据此知道该去哪个渠道核对。
}

const EMPTY_CHANNELS: string[] = [];
const CHANNEL_BADGE_LIMIT = 3; // 卡片上最多直接列出的渠道数, 其余折成 +N, 全部名单在悬停提示里。

// 缓存编辑弹层实测高度，首次打开即可正确判断是否需要向上弹出
let cachedEditOverlayHeight = 0;

export const ModelItem = memo(function ModelItem({ model, layout = 'grid', channels = EMPTY_CHANNELS }: ModelItemProps) {
    const t = useTranslations('model');
    const isListLayout = layout === 'list';
    const [isEditOpen, setIsEditOpen] = useState(false);
    const [confirmDelete, setConfirmDelete] = useState(false);
    const [overlayRect, setOverlayRect] = useState<{ top: number; left: number; width: number } | null>(null);
    const instanceId = useId();
    const editLayoutId = `edit-btn-${model.name}-${instanceId}`;
    const deleteLayoutId = `delete-btn-${model.name}-${instanceId}`;
    const cardRef = useRef<HTMLElement | null>(null);
    const [editValues, setEditValues] = useState(() => ({
        input: model.input.toString(),
        output: model.output.toString(),
        cache_read: model.cache_read.toString(),
        cache_write: model.cache_write.toString(),
        per_request: model.per_request.toString(),
    }));

    const updateModel = useUpdateModel();
    const deleteModel = useDeleteModel();

    const { Icon, className: iconClassName, color: brandColor } = useMemo(() => getModelIcon(model.name), [model.name]);
    // 各项单价全为 0 说明价格库没匹配上又没人手动定价, 这个模型的请求都按 0 元计费, 标红以免漏掉。
    const unpriced = model.input + model.output + model.cache_read + model.cache_write + model.per_request === 0;

    const updateOverlayRect = useCallback(() => {
        const card = cardRef.current;
        if (!card) return;
        const rect = card.getBoundingClientRect();
        const height = cachedEditOverlayHeight;
        // 下方空间不足时改为向上弹出，避免最后一行弹层被视口底部截断
        const flipUp = height > 0 && rect.top + height > window.innerHeight;
        const top = flipUp
            ? Math.min(Math.max(rect.bottom - height, 0), Math.max(window.innerHeight - height, 0))
            : rect.top;
        setOverlayRect((prev) => {
            if (prev && prev.top === top && prev.left === rect.left && prev.width === rect.width) {
                return prev;
            }
            return { top, left: rect.left, width: rect.width };
        });
    }, []);

    const closeEdit = useCallback(() => {
        setIsEditOpen(false);
    }, []);

    const handleOverlayHeightChange = useCallback((height: number) => {
        if (height === cachedEditOverlayHeight) return;
        cachedEditOverlayHeight = height;
        updateOverlayRect();
    }, [updateOverlayRect]);

    const handleEditClick = () => {
        setConfirmDelete(false);
        setEditValues({
            input: model.input.toString(),
            output: model.output.toString(),
            cache_read: model.cache_read.toString(),
            cache_write: model.cache_write.toString(),
        per_request: model.per_request.toString(),
        });
        // Ensure first open already has anchor geometry so layout animation can run.
        updateOverlayRect();
        setIsEditOpen(true);
    };

    const handleCancelEdit = () => {
        closeEdit();
    };

    const handleSaveEdit = () => {
        updateModel.mutate({
            name: model.name,
            input: parseFloat(editValues.input) || 0,
            output: parseFloat(editValues.output) || 0,
            cache_read: parseFloat(editValues.cache_read) || 0,
            cache_write: parseFloat(editValues.cache_write) || 0,
            per_request: parseFloat(editValues.per_request) || 0,
        }, {
            onSuccess: () => {
                closeEdit();
                toast.success(t('toast.updated'));
            },
            onError: (error) => {
                toast.error(t('toast.updateFailed'), { description: error.message });
            }
        });
    };

    const handleDeleteClick = () => {
        closeEdit();
        setConfirmDelete(true);
    };
    const handleCancelDelete = () => setConfirmDelete(false);
    const handleConfirmDelete = () => {
        deleteModel.mutate(model.name, {
            onSuccess: () => {
                setConfirmDelete(false);
                toast.success(t('toast.deleted'));
            },
            onError: (error) => {
                setConfirmDelete(false);
                toast.error(t('toast.deleteFailed'), { description: error.message });
            }
        });
    };

    useEffect(() => {
        if (!isEditOpen) return;

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') closeEdit();
        };

        updateOverlayRect();
        window.addEventListener('resize', updateOverlayRect);
        window.addEventListener('scroll', updateOverlayRect, true);
        document.addEventListener('keydown', handleKeyDown);

        return () => {
            window.removeEventListener('resize', updateOverlayRect);
            window.removeEventListener('scroll', updateOverlayRect, true);
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [isEditOpen, updateOverlayRect, closeEdit]);

    const shouldRenderEditPortal = isEditOpen || overlayRect !== null;

    return (
        <article
            ref={cardRef}
            className={cn(
                'group relative rounded-3xl border bg-card flex items-center gap-3 p-4',
                unpriced ? 'border-destructive/60 bg-destructive/5' : 'border-border',
                (isEditOpen || confirmDelete) && 'z-50'
            )}
        >
            <Icon aria-hidden="true" className={iconClassName} width={40} height={40} />

            <div className="flex-1 min-w-0 flex flex-col justify-center gap-2">
                <Tooltip>
                    <TooltipTrigger asChild>
                        <span className="flex w-fit max-w-full items-center gap-1.5 text-base font-semibold text-card-foreground leading-tight">
                            <span className="truncate">{model.name}</span>
                            {unpriced && (
                                <span className="shrink-0 rounded-md bg-destructive/15 px-1.5 py-0.5 text-[11px] font-medium text-destructive">
                                    {t('card.unpriced')}
                                </span>
                            )}
                            {model.per_request > 0 && (
                                <span className="shrink-0 rounded-md bg-primary/12 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-primary">
                                    {t('card.perRequest', { price: model.per_request.toString() })}
                                </span>
                            )}
                        </span>
                    </TooltipTrigger>
                    <TooltipContent key={model.name} side="top" sideOffset={10} align="center">
                        {model.name}
                    </TooltipContent>
                </Tooltip>

                {isListLayout ? (
                    <p className="flex items-center gap-2 overflow-hidden text-sm text-muted-foreground whitespace-nowrap">
                        <span className="inline-flex items-center gap-1">
                            <ArrowDownToLine className="size-3.5 shrink-0" style={{ color: brandColor }} />
                            {t('card.inputCache')}
                            <span className="tabular-nums">{model.input.toFixed(2)}/{model.cache_read.toFixed(2)}$</span>
                        </span>
                        <span className="text-muted-foreground/60">|</span>
                        <span className="inline-flex items-center gap-1 overflow-hidden">
                            <ArrowUpFromLine className="size-3.5 shrink-0" style={{ color: brandColor }} />
                            {t('card.outputCache')}
                            <span className="tabular-nums truncate">{model.output.toFixed(2)}/{model.cache_write.toFixed(2)}$</span>
                        </span>
                    </p>
                ) : (
                    // 四列时卡片较窄, 标签不许折行, 放不下时截断价格数字。
                    <>
                        <p className="flex min-w-0 items-center gap-1.5 whitespace-nowrap text-[13px] text-muted-foreground">
                            <ArrowDownToLine className="size-3.5 shrink-0" style={{ color: brandColor }} />
                            {t('card.inputCache')}
                            <span className="truncate tabular-nums">{model.input.toFixed(2)}/{model.cache_read.toFixed(2)}$</span>
                        </p>

                        <p className="flex min-w-0 items-center gap-1.5 whitespace-nowrap text-[13px] text-muted-foreground">
                            <ArrowUpFromLine className="size-3.5 shrink-0" style={{ color: brandColor }} />
                            {t('card.outputCache')}
                            <span className="truncate tabular-nums">{model.output.toFixed(2)}/{model.cache_write.toFixed(2)}$</span>
                        </p>
                    </>
                )}

                <div className="flex min-w-0 items-center gap-1 overflow-hidden" title={channels.join(', ')}>
                    {channels.length === 0 ? (
                        <span className="text-[11px] text-muted-foreground/70">{t('card.noChannel')}</span>
                    ) : (
                        <>
                            {channels.slice(0, CHANNEL_BADGE_LIMIT).map((name) => (
                                <span key={name} className="max-w-32 shrink-0 truncate rounded-md border border-border/70 bg-muted/40 px-1.5 text-[11px] leading-5 text-muted-foreground">
                                    {name}
                                </span>
                            ))}
                            {channels.length > CHANNEL_BADGE_LIMIT && (
                                <span className="shrink-0 text-[11px] text-muted-foreground">+{channels.length - CHANNEL_BADGE_LIMIT}</span>
                            )}
                        </>
                    )}
                </div>
            </div>

            <div
                className={cn(
                    isListLayout
                        ? 'shrink-0 flex items-center gap-2 self-center'
                        : 'shrink-0 flex flex-col justify-between self-stretch',
                    (isEditOpen || confirmDelete) && 'invisible pointer-events-none'
                )}
            >
                <motion.button
                    layoutId={editLayoutId}
                    type="button"
                    onClick={handleEditClick}
                    disabled={isEditOpen || confirmDelete}
                    className="h-9 w-9 flex items-center justify-center rounded-lg bg-muted/60 text-muted-foreground transition-colors hover:bg-muted disabled:opacity-50"
                >
                    <Pencil className="size-4" />
                </motion.button>

                <motion.button
                    layoutId={deleteLayoutId}
                    type="button"
                    onClick={handleDeleteClick}
                    disabled={isEditOpen || confirmDelete}
                    className="h-9 w-9 flex items-center justify-center rounded-lg bg-destructive/10 text-destructive transition-colors hover:bg-destructive hover:text-destructive-foreground disabled:opacity-50"
                >
                    <Trash2 className="size-4" />
                </motion.button>
            </div>

            <AnimatePresence>
                {confirmDelete && (
                    <ModelDeleteOverlay
                        layoutId={deleteLayoutId}
                        isPending={deleteModel.isPending}
                        onCancel={handleCancelDelete}
                        onConfirm={handleConfirmDelete}
                    />
                )}
            </AnimatePresence>

            {shouldRenderEditPortal && typeof document !== 'undefined'
                ? createPortal(
                    <AnimatePresence onExitComplete={() => setOverlayRect(null)}>
                        {isEditOpen && overlayRect && (
                            <div
                                className="fixed z-[90]"
                                style={{
                                    top: `${overlayRect.top}px`,
                                    left: `${overlayRect.left}px`,
                                    width: `${overlayRect.width}px`,
                                }}
                            >
                                <ModelEditOverlay
                                    layoutId={editLayoutId}
                                    onHeightChange={handleOverlayHeightChange}
                                    modelName={model.name}
                                    brandColor={brandColor}
                                    editValues={editValues}
                                    isPending={updateModel.isPending}
                                    onChange={setEditValues}
                                    onCancel={handleCancelEdit}
                                    onSave={handleSaveEdit}
                                />
                            </div>
                        )}
                    </AnimatePresence>,
                    document.body
                )
                : null}
        </article>
    );
});
