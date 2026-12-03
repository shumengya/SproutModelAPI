import { useCallback, useMemo, useState, type FormEvent } from 'react';
import { Check, ChevronRight, HelpCircle, Plus, Search, Trash2 } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
import { useTranslations } from 'use-intl';
import { useChannelStats } from '@/api/channel';
import { Button } from '@/components/ui/button';
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { ProtocolBadges } from '@/components/common/ProtocolBadges';
import { cn } from '@/lib/utils';
import { DEFAULT_GROUP_NAME, type GroupRelayConfig } from '@/api/group';
import type { SelectedMember } from './ItemList';
import { MemberList } from './ItemList';

export type GroupEditorValues = {
    name: string;
    description: string;
    relay_config: GroupRelayConfig;
    members: SelectedMember[];
};

// defaultRelayConfig 提供创建分组时的前端初始配置，与后端 DefaultGroupRelayConfig 一致。
const defaultRelayConfig: GroupRelayConfig = {
    member_max_attempts: 2,
    member_retry_interval_seconds: 3,
    member_non_stream_response_timeout_seconds: 120,
    member_stream_first_event_timeout_seconds: 30,
    member_cooldown_seconds: 60,
    member_affinity_seconds: 300,
};

// RELAY_FIELDS 是路由策略页的数值字段；min 与后端 binding 约束一致，亲和时间允许 0 表示不保持。
const RELAY_FIELDS: { field: keyof GroupRelayConfig; label: string; min: number }[] = [
    { field: 'member_max_attempts', label: 'retryCount', min: 1 },
    { field: 'member_retry_interval_seconds', label: 'retryInterval', min: 1 },
    { field: 'member_non_stream_response_timeout_seconds', label: 'nonStreamTimeout', min: 1 },
    { field: 'member_stream_first_event_timeout_seconds', label: 'streamTimeout', min: 1 },
    { field: 'member_cooldown_seconds', label: 'cooldown', min: 1 },
    { field: 'member_affinity_seconds', label: 'affinity', min: 0 },
];

// FieldHelp 渲染配置字段的简短帮助提示。
function FieldHelp({ text }: { text: string }) {
    return (
        <Tooltip>
            <TooltipTrigger asChild>
                <HelpCircle className="size-4 cursor-help text-muted-foreground" />
            </TooltipTrigger>
            <TooltipContent side="top" sideOffset={10} align="center">
                {text}
            </TooltipContent>
        </Tooltip>
    );
}

// PickerChannel 是可加入分组的一个渠道及其全部对外模型名。
export type PickerChannel = SelectedMember & { model_names: string[] };

// matchChannel 返回渠道在搜索词下的匹配情况: 渠道名命中时整个渠道都算匹配, 否则只留模型名命中的模型。
function matchChannel(channel: PickerChannel, term: string) {
    if (!term) return { visible: true, byName: true, models: channel.model_names };
    if (channel.channel_name.toLowerCase().includes(term)) return { visible: true, byName: true, models: channel.model_names };
    const models = channel.model_names.filter((name) => name.toLowerCase().includes(term));
    return { visible: models.length > 0, byName: false, models };
}

// ChannelPickerSection 列出全部渠道及其模型: 可以整渠道加入 (含之后新加的模型), 也可以展开只勾选其中几个模型。
// 搜索同时匹配渠道名与模型名, 搜模型名时各渠道自动展开、只列命中的模型, 便于跨渠道挑出同一系列建分组。
function ChannelPickerSection({
    channels,
    selectedMembers,
    onAddChannel,
    onToggleModel,
    onAddMatched,
}: {
    channels: PickerChannel[];
    selectedMembers: SelectedMember[];
    onAddChannel: (channel: PickerChannel) => void;
    onToggleModel: (channel: PickerChannel, model: string) => void;
    onAddMatched: (matches: { channel: PickerChannel; models: string[] | null }[]) => void;
}) {
    const t = useTranslations('group');
    const [searchKeyword, setSearchKeyword] = useState('');
    const [expanded, setExpanded] = useState<Set<number>>(new Set());
    const memberById = useMemo(() => new Map(selectedMembers.map((m) => [m.channel_id, m])), [selectedMembers]);
    const term = searchKeyword.trim().toLowerCase();
    const matches = channels.map((channel) => ({ channel, ...matchChannel(channel, term) })).filter((m) => m.visible);

    // 全部添加: 没有搜索词时加入全部整渠道; 有搜索词时渠道名命中的整渠道加入, 只有模型名命中的只加入命中的模型。
    const handleAddMatched = () => onAddMatched(matches.map((m) => ({ channel: m.channel, models: m.byName ? null : m.models })));

    return (
        <div className="rounded-xl border border-border/50 bg-muted/30 flex flex-col min-h-0">
            <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 px-3 py-2 border-b border-border/30 bg-muted/50">
                <span className="min-w-0 justify-self-start text-sm font-medium text-foreground">
                    {t('form.addItem')}
                </span>

                <div className="relative justify-self-center w-36">
                    <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                    <Input
                        value={searchKeyword}
                        onChange={(event) => setSearchKeyword(event.target.value)}
                        placeholder={t('form.searchPlaceholder')}
                        className="h-6 rounded-lg border-border/60 bg-background/70 pl-7 pr-2 text-xs shadow-none focus-visible:border-border/60 focus-visible:ring-0"
                        aria-label="search"
                    />
                </div>

                <button
                    type="button"
                    onClick={handleAddMatched}
                    disabled={matches.length === 0}
                    className={cn(
                        'justify-self-end shrink-0 flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium transition-colors',
                        matches.length === 0
                            ? 'text-muted-foreground/50 cursor-not-allowed'
                            : 'hover:bg-muted text-muted-foreground hover:text-foreground'
                    )}
                >
                    <Plus className="size-3.5" />
                    <span>{term ? t('form.addMatched') : t('form.addAll')}</span>
                </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-2">
                {matches.length === 0 ? (
                    <p className="py-6 text-center text-xs text-muted-foreground">{t('form.noChannels')}</p>
                ) : (
                    <div className="flex flex-col gap-1.5">
                        {matches.map(({ channel, models }) => {
                            const member = memberById.get(channel.channel_id);
                            const whole = member !== undefined && member.models.length === 0;
                            // 搜模型名时自动展开, 否则按用户点击展开。
                            const open = (term !== '' && models.length < channel.model_names.length) || expanded.has(channel.channel_id);
                            return (
                                <div
                                    key={channel.id}
                                    className={cn('rounded-lg border border-border/50 bg-background', !channel.enabled && 'grayscale')}
                                >
                                    <div className="flex items-center gap-1.5 px-2 py-2">
                                        <button
                                            type="button"
                                            onClick={() => setExpanded((prev) => {
                                                const next = new Set(prev);
                                                if (!next.delete(channel.channel_id)) next.add(channel.channel_id);
                                                return next;
                                            })}
                                            className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                                        >
                                            <ChevronRight className={cn('size-3.5 shrink-0 text-muted-foreground transition-transform', open && 'rotate-90')} />
                                            <span className="flex min-w-0 flex-col gap-0.5">
                                                <span className="truncate text-sm font-medium">{channel.channel_name}</span>
                                                <span className="flex min-w-0 items-center gap-1.5 text-[10px] text-muted-foreground">
                                                    <span className="shrink-0">
                                                        {!channel.enabled
                                                            ? t('card.channelDisabled')
                                                            : member && !whole
                                                                ? t('form.pickedOf', { picked: member.models.length, total: channel.model_names.length })
                                                                : t('card.modelCount', { count: channel.model_names.length })}
                                                    </span>
                                                    <ProtocolBadges protocols={channel.protocols} />
                                                </span>
                                            </span>
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => !whole && onAddChannel(channel)}
                                            disabled={whole}
                                            title={t('form.addWholeChannel')}
                                            className={cn('shrink-0 rounded-md p-1 text-muted-foreground', whole ? 'cursor-default' : 'hover:bg-muted hover:text-foreground')}
                                        >
                                            {whole ? <Check className="size-4 text-primary" /> : <Plus className="size-4" />}
                                        </button>
                                    </div>
                                    {open && (
                                        <div className="border-t border-border/50 py-1">
                                            {models.map((name) => {
                                                const checked = whole || (member?.models.includes(name) ?? false);
                                                return (
                                                    <label
                                                        key={name}
                                                        className={cn('flex items-center gap-2 px-3 py-1 pl-8 text-xs', whole ? 'opacity-60' : 'cursor-pointer hover:bg-muted/50')}
                                                    >
                                                        <Checkbox checked={checked} disabled={whole} onCheckedChange={() => onToggleModel(channel, name)} />
                                                        <span className="truncate">{name}</span>
                                                    </label>
                                                );
                                            })}
                                            {whole && <p className="px-3 pb-1 pl-8 text-[10px] text-muted-foreground">{t('form.wholeChannelHint')}</p>}
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>
        </div>
    );
}

// SortSection 展示已加入的渠道，拖拽或首尾按钮调整优先级。
function SortSection({
    members,
    onReorder,
    onRemove,
    removingIds,
    onClear,
}: {
    members: SelectedMember[];
    onReorder: (members: SelectedMember[]) => void;
    onRemove: (id: string) => void;
    removingIds: Set<string>;
    onClear: () => void;
}) {
    const t = useTranslations('group');

    return (
        <div className="rounded-xl border border-border/50 bg-muted/30 flex flex-col min-h-0">
            <div className="flex items-center justify-between px-3 py-2 border-b border-border/30 bg-muted/50">
                <span className="text-sm font-medium text-foreground">
                    {t('form.items')}
                    {members.length > 0 && (
                        <span className="ml-1.5 text-xs text-muted-foreground font-normal">
                            ({members.length})
                        </span>
                    )}
                </span>
                <button
                    type="button"
                    onClick={onClear}
                    disabled={members.length === 0}
                    className={cn(
                        'flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium transition-colors',
                        members.length === 0
                            ? 'text-muted-foreground/50 cursor-not-allowed'
                            : 'hover:bg-muted text-muted-foreground hover:text-foreground'
                    )}
                >
                    <Trash2 className="size-3.5" />
                    <span>{t('form.clear')}</span>
                </button>
            </div>

            <div className="flex-1 min-h-0">
                <MemberList
                    members={members}
                    onReorder={onReorder}
                    onRemove={onRemove}
                    removingIds={removingIds}
                    showConfirmDelete={false}
                />
            </div>
        </div>
    );
}

// GroupEditor 是分组创建与编辑共用的表单。
export function GroupEditor({
    initial,
    submitText,
    submittingText,
    isSubmitting,
    onSubmit,
    onCancel,
}: {
    initial?: {
        name?: string;
        description?: string;
        relay_config?: Partial<GroupRelayConfig>;
        members?: SelectedMember[];
    };
    submitText: string;
    submittingText: string;
    isSubmitting: boolean;
    onSubmit: (values: GroupEditorValues) => void;
    onCancel?: () => void;
}) {
    const t = useTranslations('group');
    const { data: channelStats = [] } = useChannelStats();
    const channels = useMemo<PickerChannel[]>(() => channelStats
        .map((channel) => ({
            id: String(channel.channel_id),
            channel_id: channel.channel_id,
            channel_name: channel.channel_name,
            enabled: channel.enabled,
            protocols: channel.protocols,
            model_count: channel.models.length,
            models: [],
            model_names: channel.models.map((m) => m.model_name).sort(),
        }))
        .sort((a, b) => a.channel_id - b.channel_id), [channelStats]);

    const [groupName, setGroupName] = useState(initial?.name ?? '');
    const [description, setDescription] = useState(initial?.description ?? '');
    const [relayConfig, setRelayConfig] = useState<GroupRelayConfig>(() => ({
        ...defaultRelayConfig,
        ...initial?.relay_config,
    }));
    const [selectedMembers, setSelectedMembers] = useState<SelectedMember[]>(initial?.members ?? []);
    const [removingIds, setRemovingIds] = useState<Set<string>>(new Set());
    // 后端禁止 default 改名：未指定分组的 API Key 按这个名称找分组。
    const nameLocked = initial?.name === DEFAULT_GROUP_NAME;

    // toMember 把渠道转成分组成员; models 为空表示整个渠道。成员里只留分组项需要的字段, 渠道的模型清单不进去。
    const toMember = (channel: PickerChannel, models: string[]): SelectedMember => ({
        id: channel.id,
        channel_id: channel.channel_id,
        channel_name: channel.channel_name,
        enabled: channel.enabled,
        protocols: channel.protocols,
        model_count: models.length || channel.model_names.length,
        models,
    });

    // 整渠道加入; 已经只选了部分模型的, 改成整渠道并保留它在顺序里的位置。
    const handleAddChannel = useCallback((channel: PickerChannel) => {
        setSelectedMembers((prev) => prev.some((m) => m.id === channel.id)
            ? prev.map((m) => (m.id === channel.id ? toMember(channel, []) : m))
            : [...prev, toMember(channel, [])]);
    }, []);

    // 勾选或取消单个模型: 渠道还没加入时以这一个模型加入, 取消到一个不剩时把渠道移出分组。
    const handleToggleModel = useCallback((channel: PickerChannel, model: string) => {
        setSelectedMembers((prev) => {
            const current = prev.find((m) => m.id === channel.id);
            if (!current) return [...prev, toMember(channel, [model])];
            if (current.models.length === 0) return prev;
            const models = current.models.includes(model)
                ? current.models.filter((name) => name !== model)
                : [...current.models, model].sort();
            if (models.length === 0) return prev.filter((m) => m.id !== channel.id);
            return prev.map((m) => (m.id === channel.id ? toMember(channel, models) : m));
        });
    }, []);

    // 批量加入: models 为 null 表示整渠道, 否则把这些模型并进该渠道已选的模型里; 已是整渠道的不动。
    const handleAddMatched = useCallback((matches: { channel: PickerChannel; models: string[] | null }[]) => {
        setSelectedMembers((prev) => {
            let next = [...prev];
            for (const { channel, models } of matches) {
                const current = next.find((m) => m.id === channel.id);
                if (models === null) {
                    next = current
                        ? next.map((m) => (m.id === channel.id ? toMember(channel, []) : m))
                        : [...next, toMember(channel, [])];
                } else if (!current) {
                    next = [...next, toMember(channel, [...models].sort())];
                } else if (current.models.length > 0) {
                    const merged = [...new Set([...current.models, ...models])].sort();
                    next = next.map((m) => (m.id === channel.id ? toMember(channel, merged) : m));
                }
            }
            return next;
        });
    }, []);

    const handleRemoveMember = useCallback((id: string) => {
        setRemovingIds((prev) => new Set(prev).add(id));
        setTimeout(() => {
            setSelectedMembers((prev) => prev.filter((m) => m.id !== id));
            setRemovingIds((prev) => { const n = new Set(prev); n.delete(id); return n; });
        }, 200);
    }, []);

    const handleClearMembers = useCallback(() => {
        setSelectedMembers([]);
        setRemovingIds(new Set());
    }, []);

    // 允许空分组：先建分组、绑定 Key，再陆续放渠道是正常流程。
    const isValid = groupName.trim().length > 0;

    const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (!isValid) return;
        onSubmit({
            name: groupName.trim(),
            description: description.trim(),
            relay_config: relayConfig,
            members: selectedMembers,
        });
    };

    return (
        <form onSubmit={handleSubmit} className="flex flex-col h-full min-h-0 ">
            <div className="flex-1 min-h-0 overflow-hidden px-1">
                <FieldGroup className="gap-4 flex flex-col min-h-0 h-full">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <Field>
                            <FieldLabel htmlFor="group-name">
                                {t('form.name')}
                                <FieldHelp text={t('form.nameHint')} />
                            </FieldLabel>
                            <Input
                                id="group-name"
                                value={groupName}
                                onChange={(e) => setGroupName(e.target.value)}
                                disabled={nameLocked}
                                className="rounded-xl"
                            />
                        </Field>
                        <Field>
                            <FieldLabel htmlFor="group-description">{t('form.description')}</FieldLabel>
                            <Input
                                id="group-description"
                                value={description}
                                onChange={(e) => setDescription(e.target.value)}
                                className="rounded-xl"
                            />
                        </Field>
                    </div>

                    <Tabs defaultValue="members" className="flex flex-1 min-h-0">
                        <TabsList className="grid w-full shrink-0 grid-cols-2">
                            <TabsTrigger value="members">{t('form.members')}</TabsTrigger>
                            <TabsTrigger value="relay">{t('form.relay')}</TabsTrigger>
                        </TabsList>

                        <TabsContent value="members" className="min-h-0 overflow-hidden">
                            <div className="grid h-full min-h-0 grid-cols-1 gap-4 md:grid-cols-2">
                                <ChannelPickerSection
                                    channels={channels}
                                    selectedMembers={selectedMembers}
                                    onAddChannel={handleAddChannel}
                                    onToggleModel={handleToggleModel}
                                    onAddMatched={handleAddMatched}
                                />
                                <SortSection
                                    members={selectedMembers}
                                    onReorder={setSelectedMembers}
                                    onRemove={handleRemoveMember}
                                    removingIds={removingIds}
                                    onClear={handleClearMembers}
                                />
                            </div>
                        </TabsContent>

                        <TabsContent value="relay" className="min-h-0 overflow-y-auto px-1">
                            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                                {RELAY_FIELDS.map(({ field, label, min }) => (
                                    <Field key={field}>
                                        <FieldLabel htmlFor={`group-${field}`}>
                                            {t(`form.${label}`)}
                                            <FieldHelp text={t(`form.${label}Hint`)} />
                                        </FieldLabel>
                                        <Input
                                            id={`group-${field}`}
                                            type="number"
                                            inputMode="numeric"
                                            min={min}
                                            step={1}
                                            value={String(relayConfig[field])}
                                            onChange={(event) => {
                                                const value = Number.parseInt(event.target.value, 10);
                                                setRelayConfig((prev) => ({ ...prev, [field]: Number.isFinite(value) && value >= min ? value : min }));
                                            }}
                                            className="rounded-xl"
                                        />
                                    </Field>
                                ))}
                            </div>
                        </TabsContent>
                    </Tabs>
                </FieldGroup>
            </div>

            <div className="pt-4 mt-auto shrink-0">
                <div className="flex gap-2">
                    {onCancel && (
                        <Button type="button" variant="secondary" className="flex-1 rounded-xl h-11" onClick={onCancel}>
                            {t('detail.actions.cancel')}
                        </Button>
                    )}
                    <Button
                        type="submit"
                        disabled={!isValid || isSubmitting}
                        className="flex-1 rounded-xl h-11"
                    >
                        {isSubmitting ? submittingText : submitText}
                    </Button>
                </div>
            </div>
        </form>
    );
}
