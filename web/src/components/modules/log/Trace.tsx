import { useMemo, useState } from 'react';
import { AlertCircle, ArrowDownLeft, ArrowUpRight, ChevronRight, Loader2 } from 'lucide-react';
import { useTranslations } from 'use-intl';
import { PROTOCOL_LABELS } from '@/api/channel';
import { type HTTPTrace, type RequestTrace, type RoundTrace } from '@/api/log';
import { CopyIconButton } from '@/components/common/CopyButton';
import { cn } from '@/lib/utils';

const protocolLabel = (bit: number) => PROTOCOL_LABELS.find((item) => item.bit === bit)?.label ?? '-';

// prettyBody 能解析为 JSON 时缩进展示，否则原样返回（SSE 事件流、HTML 错误页等）。
// 不用折叠式 JSON 视图：正文可达 512KB，逐节点渲染会卡住弹窗。
function prettyBody(body: string) {
    const text = body.trim();
    if (!text.startsWith('{') && !text.startsWith('[')) return body;
    try {
        return JSON.stringify(JSON.parse(text), null, 2);
    } catch {
        return body;
    }
}

// Collapsible 是可展开的区块；标题行常驻，内容按需挂载以免大正文拖慢首屏。
function Collapsible({ title, defaultOpen = false, children, tone }: {
    title: React.ReactNode;
    defaultOpen?: boolean;
    children: React.ReactNode;
    tone?: 'error';
}) {
    const [open, setOpen] = useState(defaultOpen);
    return (
        <div className={cn('rounded-lg border bg-background/60', tone === 'error' ? 'border-destructive/30' : 'border-border/60')}>
            <button
                type="button"
                onClick={() => setOpen((v) => !v)}
                className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left text-xs"
            >
                <ChevronRight className={cn('size-3.5 shrink-0 text-muted-foreground transition-transform', open && 'rotate-90')} />
                <span className="min-w-0 flex-1">{title}</span>
            </button>
            {open && <div className="border-t border-border/60 px-2.5 py-2 space-y-2">{children}</div>}
        </div>
    );
}

// HTTPSection 展示一次 HTTP 交互的一侧：首行、请求头 / 响应头与正文。
function HTTPSection({ label, http, direction, emptyText }: {
    label: string;
    http: HTTPTrace;
    direction: 'out' | 'in';
    emptyText: string;
}) {
    const t = useTranslations('log.trace');
    const headers = Object.entries(http.headers ?? {});
    const body = useMemo(() => prettyBody(http.body), [http.body]);
    const Icon = direction === 'out' ? ArrowUpRight : ArrowDownLeft;
    const firstLine = http.method
        ? `${http.method} ${http.url ?? ''}`
        : http.status_code ? `HTTP ${http.status_code}` : '';

    return (
        <Collapsible
            defaultOpen={false}
            title={
                <span className="flex min-w-0 items-center gap-1.5">
                    <Icon className={cn('size-3.5 shrink-0', direction === 'out' ? 'text-sky-500' : 'text-emerald-500')} />
                    <span className="shrink-0 font-medium text-foreground">{label}</span>
                    <span className={cn('truncate font-mono text-[11px]', (http.status_code ?? 0) >= 400 ? 'text-destructive' : 'text-muted-foreground')}>
                        {firstLine || emptyText}
                    </span>
                    {http.body && <span className="ml-auto shrink-0 text-[10px] text-muted-foreground tabular-nums">{(http.body.length / 1024).toFixed(1)} KB</span>}
                </span>
            }
        >
            {headers.length > 0 && (
                <div className="rounded-md bg-muted/40 px-2 py-1.5 font-mono text-[11px] leading-relaxed">
                    {headers.map(([key, value]) => (
                        <div key={key} className="break-all">
                            <span className="text-muted-foreground">{key}: </span>
                            <span className="text-foreground">{value}</span>
                        </div>
                    ))}
                </div>
            )}
            {http.body ? (
                <div className="relative">
                    <CopyIconButton
                        text={http.body}
                        className="absolute right-1 top-1 rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                        copyIconClassName="size-3.5"
                        checkIconClassName="size-3.5"
                    />
                    <pre className="max-h-96 overflow-auto rounded-md bg-muted/40 px-2 py-1.5 pr-8 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-all">
                        {body}
                    </pre>
                    {http.truncated && <p className="mt-1 text-[10px] text-amber-600">{t('truncated')}</p>}
                </div>
            ) : (
                <p className="text-[11px] text-muted-foreground">{t('noBody')}</p>
            )}
        </Collapsible>
    );
}

// RoundSection 展示一轮上游调用：目标、协议、耗时、事件统计、失败原因与上下游两侧。
function RoundSection({ round, defaultOpen }: { round: RoundTrace; defaultOpen: boolean }) {
    const t = useTranslations('log.trace');
    const running = round.duration_ms === 0 && !round.error;
    return (
        <Collapsible
            defaultOpen={defaultOpen}
            tone={round.error ? 'error' : undefined}
            title={
                <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="font-semibold text-foreground">{t('round', { index: round.round })}</span>
                    <span className="truncate text-muted-foreground">{round.channel_key}</span>
                    <span className="font-mono text-[11px] text-muted-foreground">{round.model}</span>
                    <span className="rounded border border-border/60 px-1 text-[10px] text-muted-foreground">
                        {protocolLabel(round.protocol)} · {round.passthrough ? t('passthrough') : t('converted')}
                    </span>
                    <span className="ml-auto flex items-center gap-2 text-[11px] tabular-nums text-muted-foreground">
                        {round.events > 0 && <span>{t('events', { count: round.events })}</span>}
                        {running ? <Loader2 className="size-3.5 animate-spin" /> : <span>{(round.duration_ms / 1000).toFixed(2)}s</span>}
                    </span>
                </span>
            }
        >
            {round.error && (
                <div className="flex items-start gap-1.5 rounded-md bg-destructive/10 px-2 py-1.5 text-[11px] text-destructive">
                    <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                    <span className="break-all whitespace-pre-wrap">{round.error}</span>
                </div>
            )}
            {round.event_types.length > 0 && (
                <p className="text-[11px] text-muted-foreground">
                    {t('eventTypes')}: <span className="font-mono">{round.event_types.join(', ')}{round.events > round.event_types.length ? ', …' : ''}</span>
                </p>
            )}
            <HTTPSection label={t('upstreamRequest')} http={round.upstream_request} direction="out" emptyText={t('notSent')} />
            <HTTPSection
                label={t('upstreamResponse')}
                http={round.upstream_response}
                direction="in"
                emptyText={round.connected ? t('connected') : t('noResponse')}
            />
        </Collapsible>
    );
}

// TraceView 按时间顺序展示一个请求的完整链路：客户端请求 → 各轮上游往返 → 回给客户端的响应。
export function TraceView({ trace, isLoading, error }: { trace?: RequestTrace; isLoading: boolean; error: unknown }) {
    const t = useTranslations('log.trace');
    if (isLoading) {
        return (
            <div className="flex h-full items-center justify-center">
                <Loader2 className="size-5 animate-spin text-muted-foreground" />
            </div>
        );
    }
    if (error || !trace) {
        return (
            <div className="flex h-full flex-col items-center justify-center gap-2 px-4 text-xs text-destructive">
                <AlertCircle className="size-5" />
                <span>{t('unavailable')}</span>
            </div>
        );
    }
    const lastIndex = trace.rounds.length - 1;
    return (
        <div className="space-y-2 p-3">
            <HTTPSection label={t('clientRequest')} http={trace.client_request} direction="in" emptyText="-" />
            {trace.dropped_rounds > 0 && (
                <p className="text-center text-[11px] text-muted-foreground">{t('droppedRounds', { count: trace.dropped_rounds })}</p>
            )}
            {trace.rounds.map((round, index) => (
                <RoundSection key={round.round} round={round} defaultOpen={index === lastIndex} />
            ))}
            <HTTPSection label={t('clientResponse')} http={trace.client_response} direction="out" emptyText={t('notReturned')} />
        </div>
    );
}
