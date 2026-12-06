import { memo, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { AlertCircle, ArrowDownToLine, ArrowRight, ArrowUpFromLine, Brain, Clock, Cpu, Database, DollarSign, Gauge, KeyRound, Loader2, Square, Zap, Percent } from 'lucide-react';
import { useTranslations } from 'use-intl';
import JsonView from '@uiw/react-json-view';
import { githubDarkTheme } from '@uiw/react-json-view/githubDark';
import { githubLightTheme } from '@uiw/react-json-view/githubLight';
import { useTheme } from '@/provider/theme';
import { type RelayLogOverview, useLogRequestBody, useLogResponseBody, useLogTrace, useStopRequest } from '@/api/log';
import { TraceView } from './Trace';
import { useGroupRoute } from '@/api/group';
import { Protocol } from '@/api/channel';
import { getModelIcon } from '@/lib/model-icons';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';
import { CopyIconButton } from '@/components/common/CopyButton';
import { toast } from 'sonner';
import { MemberStatus } from '@/components/modules/group/MemberStatus';
import { ProtocolBadges } from '@/components/common/ProtocolBadges';
import {
    MorphingDialog,
    MorphingDialogTrigger,
    MorphingDialogContainer,
    MorphingDialogContent,
    MorphingDialogClose,
    MorphingDialogTitle,
    MorphingDialogDescription,
    useMorphingDialog,
} from '@/components/ui/morphing-dialog';

// formatTime 将后端 RFC3339 时间转换为本地时分秒。
function formatTime(value: string) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime()) || date.getUTCFullYear() === 1) return '--';
    return date.toLocaleTimeString(undefined, {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
    });
}

// formatMilliseconds 将毫秒转换为以秒为单位的耗时文本。
function formatMilliseconds(value: number) {
    return `${(Math.max(0, value) / 1000).toFixed(2)}s`;
}

// formatRoundStartedAt 将服务端轮次开始时间格式化为本地时分秒.毫秒, 各部分固定补零。
function formatRoundStartedAt(value: string) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime()) || date.getUTCFullYear() === 1) return '--:--:--.---';
    return `${date.toLocaleTimeString(undefined, {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
    })}.${String(date.getMilliseconds()).padStart(3, '0')}`;
}

// PROTOCOL_LABELS 是协议位值对应的界面标识, 与渠道页和分组页的授权标签同一套词。
// 键是单个协议位而非掩码组合: 日志记录的是本次请求与本轮上游各自实际使用的那一个协议。
const PROTOCOL_LABELS: Record<number, string> = {
    [Protocol.OpenAIChatCompletion]: 'Chat',
    [Protocol.OpenAIResponse]: 'Response',
    [Protocol.AnthropicMessage]: 'Message',
    [Protocol.GeminiContents]: 'Gemini',
    [Protocol.OpenAIImage]: 'Image',
};

// COMPACT_METRICS 是列表行展示的指标: 行要压扁才能一屏看到更多日志, 写缓存等细项留给详情弹窗。
// MIN_SPEED_WINDOW_NS 是计算输出速度所需的最短流式输出阶段 (纳秒), 与后端统计口径一致。
const MIN_SPEED_WINDOW_NS = 500_000_000;
const COMPACT_METRICS = new Set(['time', 'apiKey', 'firstToken', 'duration', 'prompt', 'cached', 'cacheRate', 'completion', 'speed', 'cost']);

// RouteModeBadge 标出本轮是同协议透传还是协议转换: 客户端协议与本轮上游协议相同即透传, 不同即由网关转换。
// 尚未选出上游协议 (还在选路或等待) 时不显示。
function RouteModeBadge({ log }: { log: RelayLogOverview }) {
    const t = useTranslations('log.card');
    if (!log.target_protocol) return null;
    const passthrough = log.target_protocol === log.protocol;
    const from = PROTOCOL_LABELS[log.protocol] ?? '-';
    const to = PROTOCOL_LABELS[log.target_protocol] ?? '-';
    return (
        <span
            title={passthrough ? t('passthroughHint', { protocol: from }) : t('bridgedHint', { from, to })}
            className={cn(
                'shrink-0 rounded px-1 text-[10px] font-medium leading-4',
                passthrough
                    ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
            )}
        >
            {passthrough ? t('passthrough') : t('bridged')}
        </span>
    );
}

// LogMetrics 渲染时间、API Key、耗时、费用和 Token 指标; card 变体用于卡片栅格, footer 变体用于弹窗底部。
function LogMetrics({ log, now, brandColor, variant }: { log: RelayLogOverview; now: number; brandColor: string; variant: 'compact' | 'footer' }) {
    const cachedTokens = log.usage.prompt_tokens_details?.cached_tokens ?? 0;
    // 缓存率取输入缓存占全部输入 Token 的比例, 无输入时为零。
    const cacheRate = log.usage.prompt_tokens > 0 ? Math.round((cachedTokens / log.usage.prompt_tokens) * 100) : 0;
    // 请求进行中显示实时总耗时; 结束后只显示实际响应阶段耗时, 提交前结束时回退到总耗时。
    const requestActive = log.status === 'running' || log.status === 'committed';
    const elapsedMs = requestActive
        ? now - new Date(log.started_at).getTime()
        : log.duration / 1_000_000;
    const responseMs = (log.stream_duration || log.response_duration) / 1_000_000;
    const duration = formatMilliseconds(!requestActive && responseMs > 0 ? responseMs : elapsedMs);
    // 首字时间仅流式响应存在, 非流式或尚未提交时留空。
    const firstToken = log.first_token_duration > 0 ? formatMilliseconds(log.first_token_duration / 1_000_000) : '-';
    // 请求进行中使用同一份服务端快照中的字符数和流式传输时长, 结束后改用最终 Token 数。
    const outputCount = requestActive ? log.output_chars : log.usage.completion_tokens;
    // 流式输出阶段不足 0.5 秒时不算速度: 有的上游 (如 Kiro) 憋到最后一次性吐出全部内容, 输出阶段只有几毫秒,
    // 除出来是几十万 t/s; 这么短的窗口量到的是网络分包, 不是生成速度。
    const speedMs = log.stream_duration > 0
        ? (log.stream_duration >= MIN_SPEED_WINDOW_NS ? log.stream_duration / 1_000_000 : 0)
        : log.response_duration / 1_000_000;
    const outputSpeed = speedMs > 0 ? outputCount / (speedMs / 1000) : 0;
    const outputSpeedUnit = requestActive ? 'c/s' : 't/s';
    const metrics = [
        { key: 'time', Icon: Clock, iconClassName: 'size-3.5 shrink-0', iconStyle: { color: brandColor } as CSSProperties, value: formatTime(log.started_at), cellClassName: 'whitespace-nowrap col-span-5 md:col-span-1' },
        { key: 'apiKey', Icon: KeyRound, iconClassName: 'size-3.5 shrink-0 text-orange-500', value: log.api_key_name || '-', cellClassName: 'whitespace-nowrap col-span-5 md:col-span-1' },
        { key: 'firstToken', Icon: Zap, iconClassName: 'size-3.5 shrink-0 text-amber-500', value: firstToken, cellClassName: 'whitespace-nowrap col-span-5 md:col-span-1' },
        { key: 'duration', Icon: Cpu, iconClassName: 'size-3.5 shrink-0 text-blue-500', value: duration, cellClassName: 'whitespace-nowrap col-span-5 md:col-span-1' },
        { key: 'prompt', Icon: ArrowDownToLine, iconClassName: 'size-3.5 shrink-0 text-green-500', value: (log.usage.prompt_tokens - cachedTokens).toLocaleString(), cellClassName: 'whitespace-nowrap col-span-4 md:col-span-1' },
        { key: 'cached', Icon: Database, iconClassName: 'size-3.5 shrink-0 text-cyan-500', value: `${cachedTokens.toLocaleString()}`, cellClassName: 'whitespace-nowrap col-span-4 md:col-span-1' },
        { key: 'cacheRate', Icon: Percent, iconClassName: 'size-3.5 shrink-0 text-teal-500', value: `${cacheRate}%`, valueClassName: 'tabular-nums', cellClassName: 'col-span-4 md:col-span-1' },
        { key: 'completion', Icon: ArrowUpFromLine, iconClassName: 'size-3.5 shrink-0 text-purple-500', value: (requestActive ? log.output_chars.toLocaleString() : log.usage.completion_tokens.toLocaleString()), cellClassName: 'col-span-4 md:col-span-1' },
        { key: 'cacheWrite', Icon: Database, iconClassName: 'size-3.5 shrink-0 text-orange-500', value: (log.usage.prompt_tokens_details?.write_cached_tokens ?? 0).toLocaleString(), cellClassName: 'whitespace-nowrap col-span-4 md:col-span-1' },
        { key: 'speed', Icon: Gauge, iconClassName: 'size-3.5 shrink-0 text-sky-500', value: outputSpeed > 0 ? `${outputSpeed.toFixed(0)}${outputSpeedUnit}` : '-', cellClassName: 'whitespace-nowrap col-span-4 md:col-span-1' },
        { key: 'cost', Icon: DollarSign, iconClassName: 'size-3.5 shrink-0 text-emerald-500', value: log.cost.toFixed(6), cellClassName: 'whitespace-nowrap col-span-4 md:col-span-1' },
    ];

    const visible = variant === 'compact' ? metrics.filter((metric) => COMPACT_METRICS.has(metric.key)) : metrics;
    return visible.map((metric) => (
        <div
            key={metric.key}
            title={metric.key === 'apiKey' ? log.api_key_name : undefined}
            className={cn('flex min-w-0 items-center gap-1', variant === 'compact' && 'shrink-0')}
        >
            <metric.Icon className={metric.iconClassName} style={metric.iconStyle} />
            <span>{metric.value}</span>
        </div>
    ));
}

// ObservedRound 保存弹窗打开期间观察到的一轮上游请求状态。
interface ObservedRound {
    round: number; // 当前请求内递增的轮次序号。
    channelKey: string; // 本轮实际请求的渠道名称和 Key 名称, 以空格分隔。
    error: string; // 本轮最近一次上游错误。
    sending: boolean; // 本轮是否仍在等待上游响应。
    startedAt: string; // 服务端记录的本轮开始时间。
}

// JsonContent 渲染请求或响应正文, 能解析为 JSON 时使用折叠视图, 否则按纯文本展示。
function JsonContent({ content, fallbackText }: { content: string | object | undefined; fallbackText: string }) {
    const { resolvedTheme } = useTheme();

    const parsed = useMemo(() => {
        if (content === undefined || content === '') return null;
        if (typeof content !== 'string') return { isJson: true, data: content };
        try {
            return { isJson: true, data: JSON.parse(content) as object };
        } catch {
            return { isJson: false, data: content };
        }
    }, [content]);

    if (!parsed) {
        return (
            <pre className="p-4 text-xs text-muted-foreground whitespace-pre-wrap wrap-break-word leading-relaxed">
                {fallbackText}
            </pre>
        );
    }

    if (!parsed.isJson) {
        return (
            <pre className="p-4 text-xs text-muted-foreground whitespace-pre-wrap wrap-break-word font-mono leading-relaxed animate-in fade-in duration-200">
                {parsed.data as string}
            </pre>
        );
    }

    return (
        <div className="p-4 animate-in fade-in duration-200">
            <JsonView
                value={parsed.data as object}
                style={{
                    ...(resolvedTheme === 'dark' ? githubDarkTheme : githubLightTheme),
                    fontSize: '12px',
                    fontFamily: 'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace',
                    backgroundColor: 'transparent',
                }}
                displayDataTypes={false}
                displayObjectSize={false}
                collapsed={false}
            />
        </div>
    );
}

// LogDetail 渲染日志详情弹窗内容, 仅在弹窗打开期间挂载, 由此避免列表中的卡片持有详情查询和状态。
function LogDetail({ log, now, errorRounds }: { log: RelayLogOverview; now: number; errorRounds: ObservedRound[] }) {
    const t = useTranslations('log.card');
    const statusT = useTranslations('log.status');
    const [leftTab, setLeftTab] = useState<'trace' | 'request' | 'group'>('trace');
    const [rounds, setRounds] = useState<ObservedRound[]>(errorRounds);
    const [observedRoundKey, setObservedRoundKey] = useState(''); // observedRoundKey 是已记入 rounds 的最近一次日志快照, 用于跳过重复渲染。
    const [detailReady, setDetailReady] = useState(false); // 展开动画结束后才允许加载详情数据。
    const requestBody = useLogRequestBody(log.id, log.started_at, detailReady && leftTab === 'request');
    const trace = useLogTrace(log.id, log.started_at, detailReady && leftTab === 'trace', log.status === 'running' || log.status === 'committed');
    const responseBody = useLogResponseBody(log.id, log.started_at, detailReady && log.status === 'success');
    const { data: route } = useGroupRoute(log.group_id, log.model, detailReady);
    const stopRequest = useStopRequest();
    const actualModel = log.target_model || log.model;
    const { Icon, className: iconClassName, color: brandColor } = getModelIcon(log.model, actualModel);
    const errorText = log.error ?? '';
    const requestFailed = log.status === 'failed' || log.status === 'canceled';
    const responseCommitted = log.status === 'committed';
    const requestActive = log.status === 'running' || responseCommitted;
    const showRounds = log.status === 'running' || (requestFailed && rounds.length > 0);

    // 让弹窗先完成展开动画, 避免详情请求及其状态更新占用动画起步帧。
    useEffect(() => {
        const timer = window.setTimeout(() => setDetailReady(true), 600);
        return () => window.clearTimeout(timer);
    }, []);

    // 按轮次记录本次打开期间观察到的上游请求状态, 最新一轮排在最前。
    // 轮次来自逐次推送的日志, 需在渲染期比对已记录的快照累积, 不能仅由当前 log 推导。
    const roundKey = log.round === 0 ? '' : `${log.round}:${log.target_channel_key}:${log.sending}:${errorText}`;
    if (roundKey !== '' && roundKey !== observedRoundKey) {
        setObservedRoundKey(roundKey);
        setRounds((current) => {
            if (!log.sending && current.every((item) => item.round !== log.round)) return current;
            const previous = current.find((item) => item.round === log.round);
            const startedAt = previous?.startedAt ?? log.round_started_at;
            return [
                {
                    round: log.round,
                    channelKey: log.target_channel_key,
                    error: errorText,
                    sending: log.sending,
                    startedAt,
                },
                ...current.filter((item) => item.round !== log.round),
            ];
        });
    }

    return (
        <MorphingDialogContent className="relative w-[calc(100vw-2rem)] md:w-[80vw] bg-card text-card-foreground px-6 py-4 rounded-3xl h-[calc(100vh-2rem)] flex flex-col overflow-hidden">
            <MorphingDialogClose className="top-4 right-5 text-muted-foreground hover:text-foreground transition-colors" />
            <MorphingDialogTitle className="flex flex-wrap items-center gap-2 mb-3 text-sm">
                <span className="flex min-w-0 items-center gap-2 w-full md:w-auto">
                    <Icon aria-hidden="true" className={cn('hidden shrink-0 md:block', iconClassName)} width={28} height={28} />
                    <span className="shrink-0 text-xs text-muted-foreground/70"><span className="md:hidden">{PROTOCOL_LABELS[log.protocol]?.charAt(0) ?? '-'}</span><span className="hidden md:inline">{PROTOCOL_LABELS[log.protocol] ?? '-'}</span></span>
                    <span className="min-w-0 truncate font-semibold text-card-foreground">{log.model || t('unknownModel')}</span>
                    {log.requested_model && (
                                    <span className="shrink-0 text-[11px] text-amber-600 dark:text-amber-400" title={t('fuzzyMatched', { name: log.requested_model })}>≈ {log.requested_model}</span>
                                )}
                    {log.reasoning_effort && (
                        <Badge variant="outline" className="max-w-32 bg-violet-500/10 px-1.5 py-0 text-xs text-violet-700 dark:text-violet-300">
                            <Brain aria-hidden="true" />
                            <span className="truncate">{log.reasoning_effort}</span>
                        </Badge>
                    )}
                    {log.status === 'running' || responseCommitted
                        ? <Loader2 className={cn('size-3.5 animate-spin', log.status === 'committed' ? 'text-green-500' : log.round > 1 ? 'text-red-500' : 'text-muted-foreground/50')} />
                        : <ArrowRight className="size-3.5 text-muted-foreground/50" />}
                </span>
                <span className="flex items-center gap-2 w-full md:w-auto">
                    <RouteModeBadge log={log} />
                    <span className="text-xs text-muted-foreground/70"><span className="md:hidden">{PROTOCOL_LABELS[log.target_protocol]?.charAt(0) ?? '-'}</span><span className="hidden md:inline">{PROTOCOL_LABELS[log.target_protocol] ?? '-'}</span></span>
                    <Badge
                        variant="secondary"
                        className="text-xs px-1.5 py-0"
                        style={{ backgroundColor: `${brandColor}15`, color: brandColor }}
                    >
                        {log.target_channel_key || '-'}
                    </Badge>
                    <span className="text-muted-foreground">{actualModel}</span>
                </span>
            </MorphingDialogTitle>

            <MorphingDialogDescription className="flex-1 min-h-0">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 h-full min-h-0">
                    <div className="flex flex-col rounded-2xl border border-border bg-muted/30 overflow-hidden min-h-0">
                        <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border bg-muted/50 pl-1 pr-3 md:pr-4">
                            <Tabs value={leftTab} onValueChange={(value) => setLeftTab(value as 'trace' | 'request' | 'group')}>
                                <TabsList variant="text" className="p-0">
                                    <TabsTrigger value="trace" className="pr-0">
                                        {t('trace')}
                                    </TabsTrigger>
                                    <span aria-hidden="true" className="mx-1 inline-flex h-full -translate-y-px items-center text-sm font-medium leading-none text-muted-foreground/50">/</span>
                                    <TabsTrigger value="group" className="px-0">
                                        {t('group')}
                                    </TabsTrigger>
                                    <span aria-hidden="true" className="mx-1 inline-flex h-full -translate-y-px items-center text-sm font-medium leading-none text-muted-foreground/50">/</span>
                                    <TabsTrigger value="request" className="pl-0">
                                        {t('requestContent')}
                                    </TabsTrigger>
                                </TabsList>
                            </Tabs>
                            {leftTab === 'request' && (
                                <Badge variant="secondary" className="ml-auto text-xs">
                                    {(log.usage.prompt_tokens - (log.usage.prompt_tokens_details?.cached_tokens ?? 0)).toLocaleString()} {t('tokens')}
                                </Badge>
                            )}
                        </div>
                        <div className="flex-1 overflow-auto min-h-0">
                            {!detailReady ? (
                                <div className="flex h-full items-center justify-center">
                                    <Loader2 className="size-5 animate-spin text-muted-foreground" />
                                </div>
                            ) : leftTab === 'trace' ? (
                                <TraceView trace={trace.data} isLoading={trace.isLoading} error={trace.error} />
                            ) : leftTab === 'request' ? (
                                requestBody.isLoading ? (
                                    <div className="flex h-full items-center justify-center">
                                        <Loader2 className="size-5 animate-spin text-muted-foreground" />
                                    </div>
                                ) : requestBody.error ? (
                                    <div className="flex h-full flex-col items-center justify-center gap-2 px-4 text-xs text-destructive">
                                        <AlertCircle className="size-5" />
                                        <span>{t('detailUnavailable')}</span>
                                    </div>
                                ) : (
                                    <JsonContent content={requestBody.data} fallbackText={t('noRequestContent')} />
                                )
                            ) : !route ? (
                                <div className="flex h-full items-center justify-center px-4 text-xs text-muted-foreground">
                                    {t('groupUnavailable')}
                                </div>
                            ) : !route.candidates.length ? (
                                <div className="flex h-full items-center justify-center px-4 text-xs text-muted-foreground">
                                    {t('noGroupItems')}
                                </div>
                            ) : (
                                // 候选按故障转移顺序列出: 渠道优先级在前, 同一渠道内按凭据名称。
                                <div className="divide-y divide-border">
                                    {route.candidates.map((candidate, index) => {
                                        const current = route.runtime.current_grant_id === candidate.grant_id;
                                        return (
                                            <div
                                                key={candidate.grant_id}
                                                className={cn('flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-xs', !candidate.available && 'opacity-50 grayscale')}
                                            >
                                                <span className="flex size-5 shrink-0 items-center justify-center rounded-md bg-muted text-[10px] font-semibold tabular-nums text-muted-foreground">
                                                    {index + 1}
                                                </span>
                                                <span className="min-w-0 flex-1">
                                                    <span className="block truncate font-semibold text-foreground">
                                                        {candidate.channel_name}
                                                    </span>
                                                    <span className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">
                                                        <span className="truncate">{candidate.key_name}</span>
                                                        <ProtocolBadges protocols={candidate.protocols} />
                                                    </span>
                                                </span>
                                                <MemberStatus
                                                    cooldownUntil={route.runtime.cooldowns[candidate.grant_id]?.until ?? 0}
                                                    affinityUntil={current ? route.runtime.affinity_until : 0}
                                                    active={current}
                                                    now={now}
                                                />
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </div>
                    </div>

                    <div className="flex flex-col rounded-2xl border border-border bg-muted/30 overflow-hidden min-h-0">
                        <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border bg-muted/50 px-3 md:px-4">
                            <span className="text-sm font-medium text-card-foreground">
                                {showRounds ? t('retryDetails') : requestFailed ? t('errorInfo') : t('responseContent')}
                            </span>
                            <div className="ml-auto flex items-center gap-2">
                                {requestActive && (
                                    <button
                                        type="button"
                                        disabled={stopRequest.isPending}
                                        onClick={async () => {
                                            try {
                                                await stopRequest.mutateAsync({ requestId: log.id });
                                            } catch (cause) {
                                                toast.error(t('cancelFailed'), { description: cause instanceof Error ? cause.message : undefined });
                                            }
                                        }}
                                        className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-destructive transition-colors hover:bg-destructive/10 disabled:opacity-50"
                                    >
                                        {stopRequest.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <Square className="size-3.5" />}
                                        {t('cancelRequest')}
                                    </button>
                                )}
                                {!requestFailed && (
                                    <Badge variant="secondary" className="text-xs">
                                        {responseCommitted
                                            ? statusT('committed')
                                            : `${log.usage.completion_tokens.toLocaleString()} ${t('tokens')}`}
                                    </Badge>
                                )}
                            </div>
                        </div>
                        <div className="min-h-0 flex-1 overflow-auto">
                            {!detailReady ? (
                                <div className="flex h-full items-center justify-center">
                                    <Loader2 className="size-5 animate-spin text-muted-foreground" />
                                </div>
                            ) : showRounds ? (
                                rounds.length ? (
                                    <div className="divide-y divide-border">
                                        {rounds.map((round) => (
                                            <div key={round.round} className="flex flex-col gap-1.5 px-3 py-2.5 text-xs">
                                                <div className="flex items-center gap-2">
                                                    <span className="shrink-0 tabular-nums text-muted-foreground">{formatRoundStartedAt(round.startedAt)}</span>
                                                    <span className="shrink-0 text-muted-foreground">{t('retryIndex', { index: round.round })}</span>
                                                    <span className="shrink-0 font-semibold text-foreground">{round.channelKey || '-'}</span>
                                                    {round.sending ? (
                                                        <Loader2 className="ml-auto size-3.5 animate-spin text-muted-foreground" />
                                                    ) : round.error ? (
                                                        <CopyIconButton
                                                            text={round.error}
                                                            className="ml-auto p-1 rounded-md text-destructive/60 hover:text-destructive hover:bg-destructive/10 transition-colors"
                                                            copyIconClassName="size-3.5"
                                                            checkIconClassName="size-3.5"
                                                        />
                                                    ) : null}
                                                </div>
                                                {round.error && (
                                                    <div className="text-[11px] leading-relaxed text-destructive/90 whitespace-pre-wrap wrap-break-word">
                                                        {round.error}
                                                    </div>
                                                )}
                                            </div>
                                        ))}
                                    </div>
                                ) : (
                                    <div className="flex h-full items-center justify-center gap-2 text-xs text-muted-foreground">
                                        <Loader2 className="size-4 animate-spin" />
                                        {t('waitingResponse')}
                                    </div>
                                )
                            ) : responseCommitted ? (
                                <div className="flex h-full items-center justify-center gap-2 text-xs text-muted-foreground">
                                    <Loader2 className="size-4 animate-spin" />
                                    {t('responseStreaming')}
                                </div>
                            ) : requestFailed ? (
                                <JsonContent content={errorText} fallbackText={t('noResponseContent')} />
                            ) : responseBody.isLoading ? (
                                <div className="flex h-full items-center justify-center">
                                    <Loader2 className="size-5 animate-spin text-muted-foreground" />
                                </div>
                            ) : responseBody.error ? (
                                <div className="flex h-full flex-col items-center justify-center gap-2 px-4 text-xs text-destructive">
                                    <AlertCircle className="size-5" />
                                    <span>{t('detailUnavailable')}</span>
                                </div>
                            ) : (
                                <JsonContent content={responseBody.data} fallbackText={t('noResponseContent')} />
                            )}
                        </div>
                    </div>
                </div>
            </MorphingDialogDescription>

            <div className="flex w-full shrink-0 flex-wrap items-center gap-3 pt-4 mt-auto text-xs text-muted-foreground md:gap-4">
                <LogMetrics log={log} now={now} brandColor={brandColor} variant="footer" />
            </div>
        </MorphingDialogContent>
    );
}

// LogCardBody 渲染日志概览卡片, 并在弹窗打开时挂载详情面板。
function LogCardBody({ log }: { log: RelayLogOverview }) {
    const t = useTranslations('log.card');
    const { isOpen } = useMorphingDialog();
    const [now, setNow] = useState(() => Date.now());
    const [displayError, setDisplayError] = useState(log.error ?? ''); // 保留重试期间最近一次错误, 直到响应真正开始。
    const [errorRounds, setErrorRounds] = useState<ObservedRound[]>(() => log.error ? [{
        round: log.round,
        channelKey: log.target_channel_key,
        error: log.error,
        sending: log.sending,
        startedAt: log.round_started_at,
    }] : []); // 在概览卡片存留期间收集最近五次错误, 供详情打开时直接展示。
    const actualModel = log.target_model || log.model;
    const { Icon, className: iconClassName, color: brandColor } = getModelIcon(log.model, actualModel);
    const requestRunning = log.status === 'running' || log.status === 'committed';
    const errorText = log.error ?? '';
    const visibleError = log.status === 'committed' || log.status === 'success' ? '' : displayError;

    // 仅在请求进行中或弹窗打开时按 500ms 刷新, 避免已完成日志持续触发重渲染。
    useEffect(() => {
        if (!requestRunning && !isOpen) return;
        const timer = window.setInterval(() => setNow(Date.now()), 500);
        return () => window.clearInterval(timer);
    }, [isOpen, requestRunning]);

    // 新错误覆盖旧错误; 响应已开始或请求成功后清除错误提示。
    useEffect(() => {
        if (log.status === 'committed' || log.status === 'success') {
            setDisplayError('');
        } else if (errorText) {
            setDisplayError(errorText);
        }
    }, [errorText, log.status]);

    useEffect(() => {
        if (!errorText) return;
        setErrorRounds((current) => [
            {
                round: log.round,
                channelKey: log.target_channel_key,
                error: errorText,
                sending: log.sending,
                startedAt: log.round_started_at,
            },
            ...current.filter((round) => round.round !== log.round),
        ].slice(0, 5));
    }, [errorText, log.round, log.target_channel_key, log.sending, log.round_started_at]);

    return (
        <>
            <MorphingDialogTrigger
                className="rounded-xl border border-border bg-card w-full text-left"
            >
                <div className="flex items-center gap-3 px-3 py-2">
                    <Icon aria-hidden="true" className={cn('hidden shrink-0 md:block', iconClassName)} width={22} height={22} />
                    <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-0.5">
                            <span className="flex min-w-0 items-center gap-1.5 text-sm">
                                <span className="shrink-0 text-[11px] text-muted-foreground/70">{PROTOCOL_LABELS[log.protocol] ?? '-'}</span>
                                <span className="truncate font-semibold text-card-foreground">{log.model || t('unknownModel')}</span>
                                {log.requested_model && (
                                    <span className="shrink-0 text-[11px] text-amber-600 dark:text-amber-400" title={t('fuzzyMatched', { name: log.requested_model })}>≈ {log.requested_model}</span>
                                )}
                                {log.reasoning_effort && (
                                    <Badge variant="secondary" className="max-w-24 shrink-0 bg-violet-500/10 px-1 py-0 text-[11px] text-violet-700 dark:text-violet-300">
                                        <Brain aria-hidden="true" />
                                        <span className="truncate">{log.reasoning_effort}</span>
                                    </Badge>
                                )}
                                {requestRunning
                                    ? <Loader2 className={cn('size-3.5 shrink-0 animate-spin', log.status === 'committed' ? 'text-green-500' : log.round > 1 ? 'text-red-500' : 'text-muted-foreground/50')} />
                                    : <ArrowRight className="size-3.5 shrink-0 text-muted-foreground/50" />}
                                <RouteModeBadge log={log} />
                                <span className="shrink-0 text-[11px] text-muted-foreground/70">{PROTOCOL_LABELS[log.target_protocol] ?? '-'}</span>
                                <Badge
                                    variant="secondary"
                                    className="max-w-56 shrink-0 px-1.5 py-0 text-[11px]"
                                    style={{ backgroundColor: `${brandColor}15`, color: brandColor }}
                                >
                                    <span className="truncate">{log.target_channel_key || '-'}</span>
                                </Badge>
                                {actualModel !== log.model && <span className="truncate text-xs text-muted-foreground">{actualModel}</span>}
                            </span>
                            <span className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] tabular-nums text-muted-foreground">
                                <LogMetrics log={log} now={now} brandColor={brandColor} variant="compact" />
                            </span>
                        </div>
                        {visibleError && (
                            <p className="truncate text-[11px] text-destructive" title={visibleError}>
                                {log.status === 'running' ? `${t('retryIndex', { index: log.round })}: ` : ''}{visibleError}
                            </p>
                        )}
                    </div>
                </div>
            </MorphingDialogTrigger>

            <MorphingDialogContainer>
                <LogDetail log={log} now={now} errorRounds={errorRounds} />
            </MorphingDialogContainer>
        </>
    );
}

// LogCard 展示一条日志概览, 并在弹窗打开时加载详情。
export const LogCard = memo(function LogCard({ log }: { log: RelayLogOverview }) {
    return (
        <MorphingDialog>
            <LogCardBody log={log} />
        </MorphingDialog>
    );
});
