import { useQuery } from '@tanstack/react-query';
import { apiRequest } from './client';

// 在线更新已关闭：它会从原项目的 Release 覆盖本程序，升级改为手动部署，这里只保留当前版本查询。

/**
 * 获取后端当前版本 Hook
 *
 * 后端: GET /api/v1/update/now-version -> string
 */
export function useNowVersion() {
    return useQuery({
        queryKey: ['update', 'now-version'],
        queryFn: () => apiRequest<string>('/api/v1/update/now-version'),
        refetchInterval: 3600000, // 1 小时
        refetchOnMount: 'always',
    });
}
