import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { apiRequest, queryClient } from './client';

// RequestState 表示 Relay 请求的实时状态。
export type RequestState = 'running' | 'committed' | 'success' | 'failed' | 'canceled';

// RelayUsage 保存请求结束后确认的统一 Token 用量。
export interface RelayUsage {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
    prompt_tokens_details: {
        cached_tokens: number;
        write_cached_tokens?: number;
    } | null;
}

// RelayLogOverview 是请求状态流发送的完整进程内请求状态。
export interface RelayLogOverview {
    id: number;
    status: RequestState;
    started_at: string;
    duration: number;
    first_token_duration: number;
    stream_duration: number;
    response_duration: number;
    model: string;
    requested_model?: string; // 客户端原本写的模型名，仅在按近似写法匹配到 model 时给出。
    reasoning_effort: string;
    protocol: number;
    group_id: number;
    api_key_name: string;
    usage: RelayUsage;
    cost: number;
    output_chars: number;
    round: number;
    round_started_at: string;
    target_channel_key: string; // 本轮选中的渠道名称和 Key 名称, 以空格分隔。
    target_model: string;
    target_protocol: number;
    sending: boolean;
    error?: string;
}

// useClearLogs 清空已完成的内存日志。
export function useClearLogs() {
    return useMutation({
        mutationFn: () => apiRequest<null>('/api/v1/log/clear', { method: 'DELETE' }),
        onSuccess: () => queryClient.removeQueries({ queryKey: ['logs', 'history'] }),
    });
}

const HISTORY_PAGE_SIZE = 50;

// useLogHistory 分页拉取已落盘的历史日志：实时状态流只带内存里最近的请求，更早的与服务重启前的从这里翻。
// 按 ID 倒序翻页，下一页从上一页最小的 ID 之前开始。
export function useLogHistory() {
    return useInfiniteQuery({
        queryKey: ['logs', 'history'],
        queryFn: ({ pageParam }) =>
            apiRequest<RelayLogOverview[]>(`/api/v1/log/history?limit=${HISTORY_PAGE_SIZE}${pageParam ? `&before=${pageParam}` : ''}`),
        initialPageParam: 0,
        getNextPageParam: (last) => (last.length < HISTORY_PAGE_SIZE ? undefined : last[last.length - 1].id),
        staleTime: Infinity,
    });
}

// useStopRequest 按是否提供轮次参数, 中止单个轮次或整个请求。
export function useStopRequest() {
    return useMutation({
        mutationFn: ({ requestId, round }: { requestId: number; round?: number }) =>
            apiRequest<null>(`/api/v1/log/stop/${requestId}${round === undefined ? '' : `/${round}`}`, { method: 'POST' }),
    });
}

// useLogs 订阅进程内日志概览，并按 RequestID 更新同一条记录。
export function useLogs() {
    const [logs, setLogs] = useState<RelayLogOverview[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [error, setError] = useState<Error | null>(null);

    useEffect(() => {
        const source = new EventSource('./api/v1/log/overview/stream', { withCredentials: true });

        source.onopen = () => {
            setError(null);
            setIsLoading(false);
        };
        source.addEventListener('log', (event) => {
            let next: RelayLogOverview;
            try {
                next = JSON.parse((event as MessageEvent<string>).data) as RelayLogOverview;
            } catch {
                setError(new Error('Invalid log update'));
                return;
            }
            setIsLoading(false);
            setError(null);
            // 列表始终按 ID 倒序: 命中已有记录时原地替换, 新记录插入到首个更小 ID 之前,
            // 由此避免每条更新重排整个列表, 并保留未变更记录的引用以跳过卡片重渲染。
            setLogs((current) => {
                const index = current.findIndex((item) => item.id === next.id);
                if (index >= 0) {
                    const updated = current.slice();
                    updated[index] = next;
                    return updated;
                }
                const position = current.findIndex((item) => item.id < next.id);
                if (position < 0) return [...current, next];
                return [...current.slice(0, position), next, ...current.slice(position)];
            });
        });
        source.onerror = () => {
            setIsLoading(false);
            setError(new Error('Log stream disconnected'));
        };

        return () => {
            source.close();
        };
    }, []);

    return { logs, isLoading, error };
}

// useLogRequestBody 在调用方启用时按需获取指定日志的请求体。
export function useLogRequestBody(id: number, startedAt: string, enabled: boolean) {
    return useQuery({
        queryKey: ['logs', id, startedAt, 'request-body'],
        queryFn: () => apiRequest<string>(`/api/v1/log/request-body/${id}`),
        enabled,
        staleTime: Infinity,
    });
}

// useLogResponseBody 在调用方启用时获取指定日志的最终响应体。
export function useLogResponseBody(id: number, startedAt: string, enabled: boolean) {
    return useQuery({
        queryKey: ['logs', id, startedAt, 'response-body'],
        queryFn: () => apiRequest<string>(`/api/v1/log/response-body/${id}`),
        enabled,
        staleTime: Infinity,
    });
}

// HTTPTrace 是一次 HTTP 交互的一侧；头里的凭据已由后端打码。
export interface HTTPTrace {
    method?: string;
    url?: string;
    status_code?: number; // 0 或缺省表示尚未收到响应头或无从得知。
    headers?: Record<string, string>;
    body: string; // 流式响应为原样拼接的 SSE 事件。
    truncated?: boolean;
}

// RoundTrace 是一轮上游调用的完整记录。
export interface RoundTrace {
    round: number;
    started_at: string;
    duration_ms: number; // 进行中为 0。
    channel_key: string;
    model: string;
    protocol: number;
    passthrough: boolean;
    upstream_request: HTTPTrace;
    upstream_response: HTTPTrace;
    connected: boolean;
    events: number;
    event_types: string[];
    error?: string;
}

// RequestTrace 是一个请求的完整链路：客户端请求、各轮上游往返与回给客户端的响应。
export interface RequestTrace {
    client_request: HTTPTrace;
    client_response: HTTPTrace;
    rounds: RoundTrace[];
    dropped_rounds: number;
}

// useLogTrace 获取指定日志的完整链路；请求进行中时定时刷新，结束后结果不再变化。
export function useLogTrace(id: number, startedAt: string, enabled: boolean, live: boolean) {
    return useQuery({
        queryKey: ['logs', id, startedAt, 'trace'],
        queryFn: () => apiRequest<RequestTrace>(`/api/v1/log/trace/${id}`),
        enabled,
        staleTime: live ? 0 : Infinity,
        refetchInterval: live ? 1500 : false,
    });
}
