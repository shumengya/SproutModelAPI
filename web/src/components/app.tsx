import { lazy, Suspense, useDeferredValue, useEffect, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/api/user';
import {
    apiKeyDashboardStatsQueryOptions,
    apiKeyListQueryOptions,
    channelStatsQueryOptions,
    groupListQueryOptions,
    modelListQueryOptions,
    statsDailyQueryOptions,
    statsModelsQueryOptions,
    statsHoursQueryOptions,
    statsTotalQueryOptions,
} from '@/api/queries';
import { AppShell } from '@/components/app-shell';
import { LoginForm } from '@/components/modules/login';
import { APIKeyDashboard } from '@/components/modules/apikey-dashboard';
import { useAppStore } from '@/stores/app';
import { pageImports } from '@/lib/page-preload';

// 页面和顶栏操作共用 pageImports 中的懒加载模块。
const Home = lazy(() => pageImports.home().then((module) => ({ default: module.Home })));
const Channel = lazy(() => pageImports.channel().then((module) => ({ default: module.Channel })));
const Group = lazy(() => pageImports.group().then((module) => ({ default: module.Group })));
const Model = lazy(() => pageImports.model().then((module) => ({ default: module.Model })));
const APIKeys = lazy(() => pageImports.apikey().then((module) => ({ default: module.APIKeys })));
const Log = lazy(() => pageImports.log().then((module) => ({ default: module.Log })));
const Setting = lazy(() => pageImports.setting().then((module) => ({ default: module.Setting })));
const HomeActions = lazy(() => pageImports.home().then((module) => ({ default: module.HomeActions })));
const ChannelActions = lazy(() => pageImports.channel().then((module) => ({ default: module.ChannelActions })));
const GroupActions = lazy(() => pageImports.group().then((module) => ({ default: module.GroupActions })));
const ModelActions = lazy(() => pageImports.model().then((module) => ({ default: module.ModelActions })));
const Docs = lazy(() => pageImports.docs().then((module) => ({ default: module.Docs })));
const APIKeyActions = lazy(() => pageImports.apikey().then((module) => ({ default: module.APIKeyActions })));
const Guard = lazy(() => pageImports.guard().then((module) => ({ default: module.Guard })));
const GuardActions = lazy(() => pageImports.guard().then((module) => ({ default: module.GuardActions })));

// InitialLoadingGate 在当前界面提交后淡出并移除 HTML 首屏加载动画。
function InitialLoadingGate({ children }: { children: ReactNode }) {
    useEffect(() => {
        const loader = document.getElementById('initial-loader');
        if (!loader || loader.dataset.state === 'hidden') return;

        loader.dataset.state = 'hidden';
        loader.classList.add('octo-hide');
        window.setTimeout(() => loader.remove(), 220);
    }, []);

    return children;
}

// AppContainer 根据认证状态渲染登录页、API Key 页面或普通用户应用。
export function AppContainer() {
    const { isAuthenticated, isAPIKeyAuth, isLoading: authLoading } = useAuth();
    const queryClient = useQueryClient();
    const authMode = isAPIKeyAuth ? 'apikey' : 'user'; // authMode 区分两种认证模式各自需要的初始 API。
    const [readyMode, setReadyMode] = useState<string | null>(null); // readyMode 记录已完成初始请求的认证模式。
    const currentPage = useAppStore((state) => state.currentPage);
    // visibleItem 延迟提交页面切换，等待 lazy 模块在 Suspense 中准备完成。
    const visibleItem = useDeferredValue(currentPage);
    // 认证模式与已完成的模式不一致时仍需等待，避免退出登录后残留的完成标记让应用提前渲染。
    const apiReady = readyMode === authMode;

    useEffect(() => {
        if (authLoading || !isAuthenticated) return;

        let cancelled = false;

        const requests = isAPIKeyAuth
            ? [
                queryClient.fetchQuery(apiKeyDashboardStatsQueryOptions),
            ]
            : [
                queryClient.fetchQuery(apiKeyListQueryOptions),
                queryClient.fetchQuery(channelStatsQueryOptions),
                queryClient.fetchQuery(groupListQueryOptions),
                queryClient.fetchQuery(modelListQueryOptions),
                queryClient.fetchQuery(statsDailyQueryOptions),
                queryClient.fetchQuery(statsHoursQueryOptions('24h')),
                queryClient.fetchQuery(statsModelsQueryOptions('24h')),
                queryClient.fetchQuery(statsTotalQueryOptions),
            ];

        void Promise.all(requests).then(() => {
            if (!cancelled) setReadyMode(authMode);
        }, () => {
            // 初始请求失败后仍进入应用，由各查询页面展示具体错误状态。
            if (!cancelled) setReadyMode(authMode);
        });

        return () => {
            cancelled = true;
            setReadyMode(null);
        };
    }, [authMode, authLoading, isAPIKeyAuth, isAuthenticated, queryClient]);

    if (authLoading) return null;

    // 登录页面
    if (!isAuthenticated) {
        return (
            <InitialLoadingGate>
                <LoginForm />
            </InitialLoadingGate>
        );
    }

    if (!apiReady) return null;

    // API Key 认证模式 - 显示 API Key Dashboard
    if (isAPIKeyAuth) {
        return (
            <InitialLoadingGate>
                <APIKeyDashboard />
            </InitialLoadingGate>
        );
    }

    // 普通用户应用
    return (
        <AppShell
            actions={
                <Suspense fallback={null}>
                    {visibleItem === 'home' && <HomeActions />}
                    {visibleItem === 'channel' && <ChannelActions />}
                    {visibleItem === 'group' && <GroupActions />}
                    {visibleItem === 'model' && <ModelActions />}
                    {visibleItem === 'apikey' && <APIKeyActions />}
                    {visibleItem === 'guard' && <GuardActions />}
                </Suspense>
            }
        >
            <Suspense fallback={null}>
                <InitialLoadingGate>
                    {/* 切页只做 150ms 的 CSS 淡入, 旧页立即卸载: 原先旧页淡出与新页从 0.8 倍放大同时进行,
                        两页 DOM 并存, 缩放由 JS 逐帧写 transform, 每帧都要重绘重排, 切页时明显掉帧。
                        纯透明度动画由合成线程完成, 不占主线程。 */}
                    <div key={visibleItem} className="absolute inset-0 min-h-0 overflow-hidden animate-in fade-in duration-150">
                        {visibleItem === 'home' && <Home />}
                        {visibleItem === 'channel' && <Channel />}
                        {visibleItem === 'group' && <Group />}
                        {visibleItem === 'model' && <Model />}
                        {visibleItem === 'apikey' && <APIKeys />}
                        {visibleItem === 'guard' && <Guard />}
                        {visibleItem === 'log' && <Log />}
                        {visibleItem === 'docs' && <Docs />}
                        {visibleItem === 'setting' && <Setting />}
                    </div>
                </InitialLoadingGate>
            </Suspense>
        </AppShell>
    );
}
