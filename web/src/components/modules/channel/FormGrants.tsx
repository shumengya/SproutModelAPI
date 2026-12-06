import { useState, type Dispatch, type SetStateAction } from 'react';
import { AlertTriangle, ArrowRight, Check, ChevronRight, ChevronsDownUp, ChevronsUpDown, CopyPlus, Eraser, Loader2, Minus, Pencil, Plus, RefreshCw, Trash2, X, Zap, type LucideIcon } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'use-intl';
import { Protocol, PROTOCOL_LABELS } from '@/api/channel';
import { Input } from '@/components/ui/input';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@/components/ui/select';
import { IconButton } from '@/components/common/IconButton';
import { cn } from '@/lib/utils';
import type { ModelProbe } from './probe';
import { ALL_PROTOCOLS, cellKey, isConclusive, type ProtocolDetection } from './detect';
import { grantKey, upstreamOf, type ChannelFormState } from './state';

type SetFormState = Dispatch<SetStateAction<ChannelFormState>>;

// ModelEditing 是模型行的编辑态: rename 改对外名称与上游映射, alias 以该行的上游模型新建一个对外名称。
type ModelEditing = { mode: 'rename' | 'alias'; model: string; name: string; upstream: string };

// CellView 是一格协议状态的展示结论，覆盖范围内多个组合时取汇总。
type CellView = 'pending' | 'pass' | 'fail' | 'warn' | 'partial' | 'granted' | 'none';

// summarize 汇总覆盖范围内全部 (模型, 凭据) 在某协议上的状态。
// 有检测结果的组合按结果，没测过的按已保存的勾选（granted / none），使旧渠道在重测前仍能看出现状。
function summarize(state: ChannelFormState, detection: ProtocolDetection, models: string[], keyNames: string[], bit: number) {
    const views: CellView[] = [];
    const errors: string[] = [];
    let latency = 0;
    for (const modelName of models) {
        for (const keyName of keyNames) {
            const cell = detection.cells.get(cellKey(modelName, keyName, bit));
            const granted = ((state.grants.get(grantKey(modelName, keyName)) ?? 0) & bit) !== 0;
            if (!cell) {
                views.push(granted ? 'granted' : 'none');
            } else if (cell.status === 'pending') {
                views.push('pending');
            } else if (cell.result.ok) {
                views.push('pass');
                latency = Math.max(latency, cell.result.latency_ms);
            } else {
                views.push(isConclusive(cell.result) ? 'fail' : 'warn');
                errors.push(models.length * keyNames.length > 1 ? `${modelName} · ${keyName}: ${cell.result.error}` : cell.result.error);
            }
        }
    }
    let view: CellView = 'none';
    if (views.includes('pending')) view = 'pending';
    else if (views.length > 0 && views.every((v) => v === views[0])) view = views[0];
    else if (views.includes('warn')) view = 'warn';
    else if (views.length > 0) view = 'partial';
    return { view, errors, latency };
}

const CELL_ICONS: Record<CellView, { Icon: LucideIcon; className: string }> = {
    pending: { Icon: Loader2, className: 'animate-spin text-muted-foreground' },
    pass: { Icon: Check, className: 'text-emerald-600 dark:text-emerald-400' },
    fail: { Icon: X, className: 'text-destructive' },
    warn: { Icon: AlertTriangle, className: 'text-amber-500' },
    partial: { Icon: Minus, className: 'text-amber-500' },
    granted: { Icon: Check, className: 'text-muted-foreground/60' },
    none: { Icon: Minus, className: 'text-muted-foreground/30' },
};

// GrantCells 渲染一行右侧固定的五格: 四个协议的检测状态和一个删除。
// 表头, 模型行, 凭据子行的差别只是这一行覆盖的 (模型 × 凭据) 范围与删除动作, 点击某格即重测该范围在该协议上的连通性。
// 协议勾选完全由检测结果写入, 不再手动勾选: 勾错会让请求被透传到上游不存在的端点。
function GrantCells({ state, detection, models, keyNames, remove, icon: Icon, tip }: {
    state: ChannelFormState;
    detection: ProtocolDetection;
    models: string[]; // 本行覆盖的模型名。
    keyNames: string[]; // 本行覆盖的凭据名。
    remove?: () => void; // 为空表示本行没有删除动作, 末格仍占位以保持列对齐。
    icon: LucideIcon; // 删除格的图标, 表头用橡皮, 模型与凭据行用垃圾桶。
    tip: string; // 删除格的提示, 三级的删除语义不同。
}) {
    const t = useTranslations('channel.form');

    const cell = (bit: number, label: string) => {
        const { view, errors, latency } = summarize(state, detection, models, keyNames, bit);
        const { Icon: StatusIcon, className } = CELL_ICONS[view];
        const total = models.length * keyNames.length;
        const tipText = view === 'pass' ? t('detectPass', { protocol: label, ms: latency })
            : view === 'granted' ? t('detectGranted', { protocol: label })
                : view === 'none' ? t('detectNone', { protocol: label })
                    : view === 'pending' ? t('detectPending')
                        : view === 'warn' ? `${t('detectWarn')}\n${errors.join('\n')}`
                            : view === 'partial' ? t('detectPartial', { protocol: label })
                                : errors.join('\n');
        return (
            <Tooltip key={bit}>
                <TooltipTrigger asChild>
                    <button
                        type="button"
                        disabled={total === 0 || view === 'pending'}
                        onClick={() => void detection.detect(state, { models, keyNames, protocols: [bit] })}
                        className="w-7 h-7 flex items-center justify-center rounded-md transition-colors hover:bg-muted disabled:hover:bg-transparent"
                        aria-label={`${label} ${t('detectRetest')}`}
                    >
                        <StatusIcon className={cn('size-4', className)} />
                    </button>
                </TooltipTrigger>
                <TooltipContent side="top" sideOffset={6} className="max-w-80 whitespace-pre-wrap break-all">
                    {tipText}
                    {view !== 'pending' && total > 0 && <span className="block mt-1 opacity-70">{t('detectRetest')}</span>}
                    {bit === Protocol.OpenAIImage && view !== 'pending' && total > 0 && (
                        <span className="block mt-1 opacity-70">{t('detectImageCost', { count: total })}</span>
                    )}
                </TooltipContent>
            </Tooltip>
        );
    };

    return (
        <>
            {PROTOCOL_LABELS.map(({ bit, label }) => cell(bit, label))}
            <span className="w-7 flex justify-center">
                {remove && (
                    <IconButton
                        onClick={remove}
                        disabled={models.length === 0}
                        className="size-7 hover:text-destructive"
                        tip={tip}
                    >
                        <Icon className="size-3.5" />
                    </IconButton>
                )}
            </span>
        </>
    );
}

// FormGrants 模型集合与协议检测表。
// 每格的协议支持由真实请求检测决定: 新增模型与拉取到的新模型自动检测, 点任意一格重测该格覆盖的范围,
// 工具栏的检测按钮重测全部; 通过即授权该协议, 明确不通即撤销, 结论不明的保持原状。
export function FormGrants({ state, setState, detection, probe }: {
    state: ChannelFormState;
    setState: SetFormState;
    detection: ProtocolDetection;
    probe: ModelProbe;
}) {
    const t = useTranslations('channel.form');
    const { pendingKey } = probe;
    const [expanded, setExpanded] = useState<Set<string>>(new Set()); // 已展开的模型名, 支持同时展开多个。
    const [adding, setAdding] = useState('');
    const [selectedKey, setSelectedKey] = useState('');

    const keyNames = state.keys.map((k) => k.name);
    const activeKey = selectedKey || keyNames[0] || '';
    const allExpanded = state.models.length > 0 && state.models.every((m) => expanded.has(m));

    // removeGrant 移除该模型在指定凭据上的授权, 模型与凭据本身保留。
    const removeGrant = (modelName: string, keyName: string) => {
        const grants = new Map(state.grants);
        grants.delete(grantKey(modelName, keyName));
        setState({ ...state, grants });
    };

    const removeModel = (modelName: string) => {
        const grants = new Map(state.grants);
        for (const keyName of keyNames) grants.delete(grantKey(modelName, keyName));
        const upstreams = { ...state.upstreams };
        delete upstreams[modelName];
        setState({ ...state, models: state.models.filter((m) => m !== modelName), upstreams, grants });
    };

    const [editing, setEditing] = useState<ModelEditing | null>(null);

    // commitEditing 落实模型行的编辑。对外名称在渠道内唯一: 选路按它找授权, 重名时无法确定该转给哪个上游模型。
    // rename: 授权随名称搬过去; 上游模型变了则旧检测结果不再适用, 立即重测。
    // alias: 新名称指向同一上游模型, 协议支持相同, 直接复制授权而不再发检测请求。
    const commitEditing = () => {
        if (!editing) return;
        const name = editing.name.trim();
        const upstream = editing.upstream.trim() || name;
        if (!name) return;
        if (name !== editing.model && state.models.includes(name)) {
            toast.error(t('modelNameTaken', { name }));
            return;
        }
        const grants = new Map(state.grants);
        const upstreams = { ...state.upstreams };
        let models: string[];
        if (editing.mode === 'rename') {
            models = state.models.map((m) => (m === editing.model ? name : m));
            for (const keyName of keyNames) {
                const protocols = grants.get(grantKey(editing.model, keyName));
                grants.delete(grantKey(editing.model, keyName));
                if (protocols !== undefined) grants.set(grantKey(name, keyName), protocols);
            }
            delete upstreams[editing.model];
        } else {
            const index = state.models.indexOf(editing.model);
            models = [...state.models.slice(0, index + 1), name, ...state.models.slice(index + 1)];
            for (const keyName of keyNames) {
                const protocols = grants.get(grantKey(editing.model, keyName));
                if (protocols !== undefined) grants.set(grantKey(name, keyName), protocols);
            }
        }
        if (upstream !== name) upstreams[name] = upstream;
        const next = { ...state, models, upstreams, grants };
        setState(next);
        setEditing(null);
        if (editing.mode === 'rename' && upstream !== upstreamOf(state, editing.model)) {
            void detection.detect(next, { models: [name], keyNames, protocols: ALL_PROTOCOLS });
        }
    };

    // 自定义模型加入后立即对全部凭据检测四种协议, 授权由结果写入, 不再预设协议。
    const addModel = () => {
        const name = adding.trim();
        if (!name || state.models.includes(name)) return;
        const next = { ...state, models: [...state.models, name] };
        setState(next);
        setAdding('');
        void detection.detect(next, { models: [name], keyNames, protocols: ALL_PROTOCOLS });
    };

    if (state.keys.length === 0) {
        return <p className="flex h-full items-center justify-center text-sm text-muted-foreground">{t('keysRequiredFirst')}</p>;
    }

    return (
        // 撑满步骤区高度, 模型列表内部滚动, 避免与步骤区形成两层滚动容器。
        <div className="flex flex-col gap-3 h-full min-h-0">
            {/* 凭据选择作用于拉取模型, 使新增模型与它所属的凭据在同一行里对应清楚。 */}
            <div className="flex items-center gap-2 shrink-0">
                <Select value={activeKey} onValueChange={setSelectedKey}>
                    <SelectTrigger className="rounded-xl h-9 w-32"><SelectValue /></SelectTrigger>
                    <SelectContent className="rounded-xl">
                        {state.keys.map((k) => (
                            <SelectItem key={k.name} value={k.name} className="rounded-lg">{k.name}</SelectItem>
                        ))}
                    </SelectContent>
                </Select>
                <Input
                    value={adding}
                    onChange={(e) => setAdding(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addModel(); } }}
                    placeholder={t('modelCustomPlaceholder')}
                    className="rounded-xl h-9 flex-1"
                />
                <IconButton
                    onClick={addModel}
                    disabled={!adding.trim() || state.models.includes(adding.trim())}
                    className="size-9"
                    tip={t('modelAdd')}
                >
                    <Plus className="size-4" />
                </IconButton>
                <IconButton
                    onClick={() => void probe.probe(state, activeKey)}
                    disabled={pendingKey !== null || !state.base_url.trim()}
                    className="size-9"
                    tip={t('modelRefresh')}
                >
                    <RefreshCw className={`size-4 ${pendingKey !== null ? 'animate-spin' : ''}`} />
                </IconButton>
                <IconButton
                    onClick={() => void detection.detect(state, { models: state.models, keyNames, protocols: ALL_PROTOCOLS })}
                    disabled={detection.pending > 0 || state.models.length === 0 || !state.base_url.trim()}
                    className="size-9"
                    tip={t('detectAll')}
                >
                    {detection.pending > 0 ? <Loader2 className="size-4 animate-spin" /> : <Zap className="size-4" />}
                </IconButton>
            </div>

            <div className="flex-1 min-h-0 flex flex-col rounded-xl border border-border overflow-hidden">
                {/* 展开折叠在最左, 与下面模型行的箭头同侧; 协议标签, 四个状态格和清空靠右成组。 */}
                <div className="flex items-center gap-1 px-3 py-2 border-b border-border bg-muted/30 shrink-0">
                    {/* 全部展开与全部折叠共用一个按钮: 已全展开时折叠, 否则展开全部。 */}
                    <IconButton
                        onClick={() => setExpanded(allExpanded ? new Set() : new Set(state.models))}
                        disabled={state.models.length === 0}
                        className="size-5"
                        tip={allExpanded ? t('grantCollapseAll') : t('grantExpandAll')}
                    >
                        {allExpanded ? <ChevronsDownUp className="size-3.5" /> : <ChevronsUpDown className="size-3.5" />}
                    </IconButton>
                    <span className="ml-auto min-w-0 truncate text-xs text-muted-foreground">
                        {detection.pending > 0 ? t('detectProgress', { count: detection.pending }) : PROTOCOL_LABELS.map(({ label }) => label.toLowerCase()).join(' / ')}
                    </span>
                    {/* 表头覆盖全部模型全部凭据, 点格即整列重测, 删除即清空全部模型及其授权。 */}
                    <GrantCells
                        state={state} detection={detection}
                        models={state.models} keyNames={keyNames}
                        remove={() => setState({ ...state, models: [], grants: new Map() })}
                        icon={Eraser}
                        tip={t('grantClearAll')}
                    />
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
                    {state.models.length === 0 ? (
                        <p className="px-3 py-6 text-center text-sm text-muted-foreground">{t('modelNoSelected')}</p>
                    ) : state.models.map((modelName) => {
                        const isOpen = expanded.has(modelName);
                        const granted = keyNames.filter(
                            (keyName) => (state.grants.get(grantKey(modelName, keyName)) ?? 0) !== 0
                        ).length;
                        const upstream = state.upstreams[modelName];
                        const rowEditing = editing?.model === modelName ? editing : null;
                        return (
                            <div key={modelName} className="border-b border-border last:border-0">
                                {rowEditing && (
                                    // 编辑行: 左为对外名称 (客户端请求用), 右为实际请求的上游模型名。
                                    <div className="flex items-center gap-1.5 px-3 py-1.5 bg-muted/30">
                                        <Input
                                            autoFocus
                                            value={rowEditing.name}
                                            onChange={(e) => setEditing({ ...rowEditing, name: e.target.value })}
                                            onKeyDown={(e) => {
                                                if (e.key === 'Enter') { e.preventDefault(); commitEditing(); }
                                                if (e.key === 'Escape') setEditing(null);
                                            }}
                                            placeholder={t('modelExposedPlaceholder')}
                                            className="h-7 flex-1 rounded-lg text-sm"
                                        />
                                        <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" />
                                        <Input
                                            value={rowEditing.upstream}
                                            onChange={(e) => setEditing({ ...rowEditing, upstream: e.target.value })}
                                            onKeyDown={(e) => {
                                                if (e.key === 'Enter') { e.preventDefault(); commitEditing(); }
                                                if (e.key === 'Escape') setEditing(null);
                                            }}
                                            disabled={rowEditing.mode === 'alias'}
                                            placeholder={t('modelUpstreamPlaceholder')}
                                            className="h-7 flex-1 rounded-lg font-mono text-xs"
                                        />
                                        <IconButton onClick={commitEditing} disabled={!rowEditing.name.trim()} className="size-7" tip={t('save')}>
                                            <Check className="size-3.5" />
                                        </IconButton>
                                        <IconButton onClick={() => setEditing(null)} className="size-7" tip={t('cancel')}>
                                            <X className="size-3.5" />
                                        </IconButton>
                                    </div>
                                )}
                                <div className={cn('group/model flex items-center gap-1 px-3 py-1.5', rowEditing?.mode === 'rename' && 'hidden')}>
                                    <button
                                        type="button"
                                        onClick={() => setExpanded((prev) => {
                                            const next = new Set(prev);
                                            if (!next.delete(modelName)) next.add(modelName);
                                            return next;
                                        })}
                                        className="flex items-center gap-1.5 flex-1 min-w-0 text-left"
                                    >
                                        <ChevronRight className={`size-3.5 shrink-0 text-muted-foreground transition-transform ${isOpen ? 'rotate-90' : ''}`} />
                                        <span className="text-sm truncate">{modelName}</span>
                                        {/* 有映射时标出实际请求的上游模型, 否则看不出这一行到底调的是谁。 */}
                                        {upstream && (
                                            <span className="flex min-w-0 items-center gap-0.5 text-xs text-muted-foreground">
                                                <ArrowRight className="size-3 shrink-0" />
                                                <span className="truncate font-mono">{upstream}</span>
                                            </span>
                                        )}
                                        <span className="text-xs text-muted-foreground tabular-nums shrink-0">
                                            {granted}/{keyNames.length}
                                        </span>
                                    </button>
                                    <span className="flex shrink-0 items-center opacity-0 transition-opacity group-hover/model:opacity-100 focus-within:opacity-100">
                                        <IconButton
                                            onClick={() => setEditing({ mode: 'rename', model: modelName, name: modelName, upstream: upstreamOf(state, modelName) })}
                                            className="size-7"
                                            tip={t('modelRename')}
                                        >
                                            <Pencil className="size-3.5" />
                                        </IconButton>
                                        <IconButton
                                            onClick={() => setEditing({ mode: 'alias', model: modelName, name: '', upstream: upstreamOf(state, modelName) })}
                                            className="size-7"
                                            tip={t('modelAddAlias')}
                                        >
                                            <CopyPlus className="size-3.5" />
                                        </IconButton>
                                    </span>
                                    <GrantCells
                                        state={state} detection={detection}
                                        models={[modelName]} keyNames={keyNames}
                                        remove={() => removeModel(modelName)}
                                        icon={Trash2}
                                        tip={t('modelRemove')}
                                    />
                                </div>

                                {/* 未授权的凭据也要列出, 否则看不到它在各协议上的检测结果; 压暗以区分于已授权的凭据。 */}
                                {isOpen && state.keys.map((channelKey) => {
                                    const protocols = state.grants.get(grantKey(modelName, channelKey.name)) ?? 0;
                                    return (
                                        <div
                                            key={channelKey.name}
                                            className={`flex items-center gap-1 pl-9 pr-3 py-1 bg-muted/20 ${protocols === 0 ? 'opacity-60' : ''}`}
                                        >
                                            <span className="flex-1 text-xs text-muted-foreground truncate">{channelKey.name}</span>
                                            <GrantCells
                                                state={state} detection={detection}
                                                models={[modelName]} keyNames={[channelKey.name]}
                                                remove={protocols !== 0 ? () => removeGrant(modelName, channelKey.name) : undefined}
                                                icon={Trash2}
                                                tip={t('grantRemove')}
                                            />
                                        </div>
                                    );
                                })}
                            </div>
                        );
                    })}
                </div>
            </div>
        </div>
    );
}
