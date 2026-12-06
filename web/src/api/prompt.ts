import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from './client';

/**
 * 提示词拦截规则
 */
export type PromptRuleAction = 'block' | 'replace';

export interface PromptRule {
    id: number;
    name: string; // 规则名称，拒绝请求时用于向客户端说明原因
    keyword: string; // 匹配文本，按不区分大小写的字面量匹配
    action: PromptRuleAction; // block：直接拒绝；replace：替换后继续转发
    replacement: string; // 替换文本，仅 replace 使用，留空表示删除命中文本
    enabled: boolean;
}

export type PromptRuleFormData = Omit<PromptRule, 'id'>;

const PROMPT_RULE_QUERY_KEY = ['promptRules', 'list'];

/**
 * 获取提示词拦截规则列表 Hook
 */
export function usePromptRuleList() {
    return useQuery({
        queryKey: PROMPT_RULE_QUERY_KEY,
        queryFn: () => apiRequest<PromptRule[]>('/api/v1/prompt-rule/list'),
        refetchOnMount: 'always',
    });
}

export function useCreatePromptRule() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (data: PromptRuleFormData) =>
            apiRequest<PromptRule>('/api/v1/prompt-rule/create', { method: 'POST', body: data }),
        onSuccess: () => queryClient.invalidateQueries({ queryKey: PROMPT_RULE_QUERY_KEY }),
    });
}

export function useUpdatePromptRule() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (data: PromptRule) =>
            apiRequest<PromptRule>('/api/v1/prompt-rule/update', { method: 'POST', body: data }),
        onSuccess: () => queryClient.invalidateQueries({ queryKey: PROMPT_RULE_QUERY_KEY }),
    });
}

export function useDeletePromptRule() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (id: number) =>
            apiRequest<null>(`/api/v1/prompt-rule/delete/${id}`, { method: 'DELETE' }),
        onSuccess: () => queryClient.invalidateQueries({ queryKey: PROMPT_RULE_QUERY_KEY }),
    });
}
