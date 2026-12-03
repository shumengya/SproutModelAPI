import { useMemo } from 'react';
import { Loader2, Logs } from 'lucide-react';
import { useTranslations } from 'use-intl';
import { useLogHistory, useLogs, type RelayLogOverview } from '@/api/log';
import { VirtualizedGrid } from '@/components/common/VirtualizedGrid';
import { LogCard } from './Item';

// Log 展示进程内日志概览，并按 RequestID 实时更新卡片。
export function Log() {
    const t = useTranslations('log');
    const { logs: liveLogs, isLoading, error } = useLogs();
    const history = useLogHistory();
    // 实时流与历史按 ID 合并, 同一条以实时流为准 (它还在更新); 历史里只有已结束的请求。
    const logs = useMemo(() => {
        const byId = new Map<number, RelayLogOverview>();
        for (const page of history.data?.pages ?? []) {
            for (const log of page) byId.set(log.id, log);
        }
        for (const log of liveLogs) byId.set(log.id, log);
        return [...byId.values()].sort((a, b) => b.id - a.id);
    }, [history.data, liveLogs]);

    if (isLoading && history.isLoading) {
        return (
            <div className="flex h-full items-center justify-center">
                <Loader2 className="size-6 animate-spin text-muted-foreground" />
            </div>
        );
    }

    if (logs.length === 0) {
        return (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-muted-foreground">
                {!error && <Logs className="size-8" />}
                <span className="text-sm">{error ? t('list.disconnected') : t('list.empty')}</span>
            </div>
        );
    }

    return (
        <div className="flex h-full min-h-0 flex-col gap-3">
            {error && (
                <div className="flex shrink-0 items-center justify-center px-1 pb-3 text-xs text-destructive">
                    <span>{t('list.disconnected')}</span>
                </div>
            )}
            <div className="min-h-0 flex-1">
                <VirtualizedGrid
                    items={logs}
                    layout="list"
                    columns={{ default: 1 }}
                    estimateItemHeight={52}
                    gap={8}
                    overscan={8}
                    getItemKey={(log) => `log-${log.id}`}
                    renderItem={(log) => <LogCard log={log} />}
                    onReachEnd={() => void history.fetchNextPage()}
                    reachEndEnabled={history.hasNextPage && !history.isFetchingNextPage}
                    footer={history.isFetchingNextPage ? (
                        <div className="flex justify-center py-3"><Loader2 className="size-4 animate-spin text-muted-foreground" /></div>
                    ) : !history.hasNextPage && logs.length > 0 ? (
                        <p className="py-3 text-center text-xs text-muted-foreground">{t('list.end')}</p>
                    ) : null}
                />
            </div>
        </div>
    );
}
