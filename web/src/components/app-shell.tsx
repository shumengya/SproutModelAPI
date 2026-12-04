import type { CSSProperties, ReactNode } from 'react';
import { ChevronsLeft, ChevronsRight } from 'lucide-react';
import { useTranslations } from 'use-intl';
import Logo from '@/components/modules/logo';
import { NAV_ITEMS, useAppStore, type Page } from '@/stores/app';
import { preloadPage } from '@/lib/page-preload';
import { cn } from '@/lib/utils';

// AppShell 作为普通用户界面的稳定布局层: 桌面端左侧是可收起的侧边栏, 移动端底部是图标 Dock。
export function AppShell({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
    const currentPage = useAppStore((state) => state.currentPage);
    const direction = useAppStore((state) => state.direction);
    const setCurrentPage = useAppStore((state) => state.setCurrentPage);
    const collapsed = useAppStore((state) => state.sidebarCollapsed);
    const toggleSidebar = useAppStore((state) => state.toggleSidebar);
    const t = useTranslations('navbar');
    const tCommon = useTranslations('common');
    const activeIndex = NAV_ITEMS.findIndex((route) => route.id === currentPage);

    const go = (page: Page) => {
        preloadPage(page);
        setCurrentPage(page);
    };

    return (
        <div className="flex h-dvh animate-in overflow-hidden fade-in duration-300">
            {/* 宽度切换不做过渡: 侧边栏变宽时右侧整页逐帧重排, 虚拟列表还会跟着逐帧重算列数。 */}
            <aside
                className={cn(
                    'hidden h-full shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground md:flex',
                    collapsed ? 'w-[4.75rem]' : 'w-56',
                )}
            >
                <div className="flex h-20 shrink-0 items-center gap-2.5 overflow-hidden px-5">
                    <Logo size={36} />
                    {!collapsed && (
                        <div className="min-w-0">
                            <span className="block truncate text-base font-bold leading-tight">{tCommon('appName')}</span>
                            <span className="block truncate text-[11px] font-medium tracking-wide text-muted-foreground">SproutModelAPI</span>
                        </div>
                    )}
                </div>
                <nav aria-label="Main Navigation" className="flex flex-1 flex-col gap-1 overflow-y-auto px-3 py-2">
                    {NAV_ITEMS.map((route) => {
                        const isActive = currentPage === route.id;
                        return (
                            <button
                                key={route.id}
                                type="button"
                                aria-label={route.label}
                                aria-current={isActive ? 'page' : undefined}
                                title={collapsed ? t(route.id) : undefined}
                                onMouseEnter={() => preloadPage(route.id)}
                                onFocus={() => preloadPage(route.id)}
                                onClick={() => go(route.id)}
                                className={cn(
                                    'flex h-11 shrink-0 items-center gap-3 rounded-xl px-3.5 text-sm font-medium transition-colors',
                                    isActive
                                        ? 'bg-primary/12 font-semibold text-primary'
                                        : 'text-sidebar-foreground/70 hover:bg-foreground/5 hover:text-sidebar-foreground',
                                )}
                            >
                                <route.icon className="size-5 shrink-0" strokeWidth={2} />
                                {!collapsed && <span className="truncate">{t(route.id)}</span>}
                            </button>
                        );
                    })}
                </nav>
                <div className="shrink-0 border-t border-sidebar-border p-3">
                    <button
                        type="button"
                        onClick={toggleSidebar}
                        title={collapsed ? t('expand') : undefined}
                        className="flex h-10 w-full items-center gap-3 rounded-xl px-3.5 text-sm text-sidebar-foreground/60 transition-colors hover:bg-foreground/5 hover:text-sidebar-foreground"
                    >
                        {collapsed ? <ChevronsRight className="size-5 shrink-0" /> : <ChevronsLeft className="size-5 shrink-0" />}
                        {!collapsed && <span>{t('collapse')}</span>}
                    </button>
                </div>
            </aside>

            <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
                <div className="mx-auto flex h-full w-full max-w-[90rem] min-h-0 flex-col px-3 md:px-6">
                    <header className="my-3 md:my-6 flex flex-none items-center gap-x-2 px-2">
                        {/* 桌面端标识已在侧边栏顶部 */}
                        <span className="md:hidden"><Logo size={40} /></span>
                        <div className="min-w-0 flex-1 overflow-hidden">
                            {/* 标题切换用 CSS 动画: 合成线程即可完成, 不像 JS 逐帧写 transform 那样每帧重绘整个页面图层;
                                也不再等旧标题退场, 切页时标题立即开始进场。 */}
                            <div
                                key={currentPage}
                                className={cn(
                                    'flex items-center animate-in fade-in duration-200',
                                    direction > 0 ? 'slide-in-from-bottom-4' : direction < 0 && 'slide-in-from-top-4',
                                )}
                            >
                                <span className="mt-1 truncate text-3xl font-bold">
                                    {t(currentPage)}
                                </span>
                            </div>
                        </div>
                        {actions && <div className="ml-auto">{actions}</div>}
                    </header>

                    <main className="relative flex min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden">
                        {children}
                    </main>
                </div>
            </div>

            {/* 移动端底部 Dock: 屏幕太窄放不下侧边栏, 只显示图标, 选中背景随选中项平移。 */}
            <nav
                aria-label="Mobile Navigation"
                className="fixed bottom-6 left-1/2 z-50 isolate flex -translate-x-1/2 animate-in items-center gap-1 rounded-3xl border border-sidebar-border bg-sidebar p-3 text-sidebar-foreground fade-in zoom-in-95 duration-300 [--nav-item:2.5rem] max-[25rem]:[--nav-item:2.25rem] md:hidden"
            >
                <span
                    aria-hidden="true"
                    className="pointer-events-none absolute left-3 top-3 z-0 size-(--nav-item) rounded-2xl bg-primary/15 transition-transform duration-300 ease-out [transform:translateX(calc((var(--nav-item)_+_0.25rem)_*_var(--nav-index)))]"
                    style={{ '--nav-index': activeIndex } as CSSProperties}
                />
                {NAV_ITEMS.map((route) => {
                    const isActive = currentPage === route.id;
                    return (
                        <button
                            key={route.id}
                            type="button"
                            aria-label={route.label}
                            aria-current={isActive ? 'page' : undefined}
                            onTouchStart={() => preloadPage(route.id)}
                            onClick={() => go(route.id)}
                            className={cn(
                                'relative z-10 flex size-(--nav-item) items-center justify-center rounded-2xl p-2 max-[25rem]:p-1.5 transition-[color,scale] duration-150 ease-linear active:scale-95',
                                isActive ? 'text-primary' : 'text-sidebar-foreground/60',
                            )}
                        >
                            <route.icon strokeWidth={2} />
                        </button>
                    );
                })}
            </nav>
        </div>
    );
}
