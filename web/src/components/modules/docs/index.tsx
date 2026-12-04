import { useEffect, useRef, useState } from 'react';
import {
    ArrowRight, BookOpen, Cable, Database, DollarSign, FlaskConical, Gauge, HelpCircle, Info, KeyRound,
    Layers, LifeBuoy, Plug, Repeat, Route, ScrollText, Tags, Zap,
} from 'lucide-react';
import { useTranslations } from 'use-intl';
import { CopyIconButton } from '@/components/common/CopyButton';
import Logo from '@/components/modules/logo';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { preloadPage } from '@/lib/page-preload';
import { cn } from '@/lib/utils';
import { useAppStore, type Page } from '@/stores/app';
import { Bullets, CodeBlock, Rich, Section } from './parts';
import { authForms, clientSnippets, ENDPOINTS, gatewayBase, usageRequest, usageResponse, type Placeholders } from './snippets';

type Item = { title: string; desc: string };

const SECTIONS = [
    { id: 'intro', icon: BookOpen },
    { id: 'start', icon: Zap },
    { id: 'endpoints', icon: Plug },
    { id: 'clients', icon: Cable },
    { id: 'quota', icon: Gauge },
    { id: 'routing', icon: Route },
    { id: 'data', icon: Database },
    { id: 'faq', icon: HelpCircle },
] as const;
type SectionId = (typeof SECTIONS)[number]['id'];

// 与文案里 features / steps 的顺序一一对应。
const FEATURE_ICONS = [Layers, Repeat, FlaskConical, Tags, LifeBuoy, KeyRound, ScrollText, DollarSign];
const STEP_PAGES: Page[] = ['channel', 'group', 'apikey', 'model'];

// Docs 是文档页: 功能介绍与使用方法, 示例里直接填好当前网关地址; 宽屏右侧是随滚动高亮的目录。
export function Docs() {
    const t = useTranslations('docs');
    const tNav = useTranslations('navbar');
    const setCurrentPage = useAppStore((state) => state.setCurrentPage);
    const scrollRef = useRef<HTMLDivElement>(null);
    const [active, setActive] = useState<SectionId>('intro');

    // 顶部已越过滚动区 30% 高度那条线的最后一个章节即当前章节; 滚到底时取最后一章, 末尾几章太矮, 到不了那条线。
    // 每次滚动按位置重算, 不依赖进出事件: 跳着滚动时进出事件会漏掉中间的章节。
    useEffect(() => {
        const root = scrollRef.current;
        if (!root) return;
        let frame = 0;
        const update = () => {
            frame = 0;
            const line = root.getBoundingClientRect().top + root.clientHeight * 0.3;
            let current: SectionId = SECTIONS[0].id;
            for (const { id } of SECTIONS) {
                const top = document.getElementById(`docs-${id}`)?.getBoundingClientRect().top;
                if (top !== undefined && top <= line) current = id;
            }
            if (root.scrollTop + root.clientHeight >= root.scrollHeight - 2) current = SECTIONS[SECTIONS.length - 1].id;
            setActive(current);
        };
        const onScroll = () => {
            if (!frame) frame = requestAnimationFrame(update);
        };
        root.addEventListener('scroll', onScroll, { passive: true });
        return () => {
            root.removeEventListener('scroll', onScroll);
            cancelAnimationFrame(frame);
        };
    }, []);

    const jump = (id: SectionId) => {
        setActive(id);
        document.getElementById(`docs-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    const go = (page: Page) => {
        preloadPage(page);
        setCurrentPage(page);
    };

    const ph: Placeholders = { base: gatewayBase, key: t('placeholder.key'), model: t('placeholder.model'), hello: t('placeholder.hello') };
    const features = t.raw('intro.features') as Item[];
    const steps = t.raw('start.steps') as Item[];
    const endpointNames = t.raw('endpoints.rows') as string[];
    const quotaItems = t.raw('quota.items') as Item[];
    const fields = t.raw('quota.fields') as { name: string; desc: string }[];
    const faq = t.raw('faq.items') as { q: string; a: string }[];
    const snippets = clientSnippets(ph);

    return (
        <div ref={scrollRef} className="h-full min-h-0 overflow-y-auto overscroll-contain rounded-t-3xl pb-24 md:pb-4">
            <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_12rem]">
                <div className="min-w-0 space-y-4">
                    <section
                        id="docs-intro"
                        data-docs-section="intro"
                        className="relative overflow-hidden rounded-3xl border border-border/70 bg-card p-5 text-card-foreground shadow-xs md:p-7"
                    >
                        <div aria-hidden="true" className="pointer-events-none absolute -right-16 -top-20 size-72 rounded-full bg-primary/10 blur-3xl" />
                        <div className="relative flex flex-col gap-5 md:flex-row md:items-center">
                            <Logo size={64} />
                            <div className="min-w-0 flex-1">
                                <h2 className="text-2xl font-bold">
                                    {t('intro.title')}
                                    <span className="ml-2 align-middle text-sm font-medium tracking-wide text-muted-foreground">SproutModelAPI</span>
                                </h2>
                                <p className="mt-2 max-w-3xl text-sm leading-relaxed text-muted-foreground">{t('intro.lead')}</p>
                            </div>
                        </div>
                        <div className="relative mt-5 flex min-w-0 items-center gap-3 rounded-2xl border border-border/70 bg-background/60 px-4 py-3">
                            <div className="min-w-0 flex-1">
                                <div className="text-[11px] text-muted-foreground">{t('baseUrl')} · {t('baseUrlHint')}</div>
                                <div className="truncate font-mono text-sm font-semibold">{gatewayBase}</div>
                            </div>
                            <CopyIconButton
                                text={gatewayBase}
                                className="flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                                copyIconClassName="size-4"
                                checkIconClassName="size-4"
                            />
                        </div>
                        <div className="relative mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                            {features.map((item, i) => {
                                const Icon = FEATURE_ICONS[i] ?? Layers;
                                return (
                                    <div key={item.title} className="rounded-2xl border border-border/60 bg-background/50 p-4">
                                        <div className="flex items-center gap-2 text-sm font-semibold">
                                            <Icon className="size-4 text-primary" />
                                            {item.title}
                                        </div>
                                        <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground"><Rich text={item.desc} /></p>
                                    </div>
                                );
                            })}
                        </div>
                    </section>

                    <Section id="start" icon={Zap} title={t('start.title')}>
                        <ol className="grid gap-3 md:grid-cols-2">
                            {steps.map((step, i) => (
                                <li key={step.title} className="flex gap-3 rounded-2xl border border-border/60 p-4">
                                    <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">{i + 1}</span>
                                    <div className="min-w-0 flex-1">
                                        <div className="text-sm font-semibold">{step.title}</div>
                                        <p className="mt-1 text-xs leading-relaxed text-muted-foreground"><Rich text={step.desc} /></p>
                                        <button
                                            type="button"
                                            onClick={() => go(STEP_PAGES[i])}
                                            onMouseEnter={() => preloadPage(STEP_PAGES[i])}
                                            className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                                        >
                                            {t('go')} {tNav(STEP_PAGES[i])}
                                            <ArrowRight className="size-3" />
                                        </button>
                                    </div>
                                </li>
                            ))}
                        </ol>
                    </Section>

                    <Section id="endpoints" icon={Plug} title={t('endpoints.title')}>
                        <p className="mb-3 text-sm text-muted-foreground">{t('endpoints.lead')}</p>
                        <div className="divide-y divide-border/60 overflow-hidden rounded-2xl border border-border/70">
                            {ENDPOINTS.map((endpoint, i) => (
                                <div key={endpoint.paths[0]} className="grid gap-1.5 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)] sm:items-center sm:gap-4">
                                    <div className="text-sm font-medium"><Rich text={endpointNames[i]} /></div>
                                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                                        <span
                                            className={cn(
                                                'rounded-md px-1.5 py-0.5 font-mono text-[10px] font-bold',
                                                endpoint.method === 'GET' ? 'bg-sky-500/12 text-sky-600 dark:text-sky-400' : 'bg-primary/12 text-primary',
                                            )}
                                        >
                                            {endpoint.method}
                                        </span>
                                        {endpoint.paths.map((path) => (
                                            <code key={path} className="break-all font-mono text-xs">{path}</code>
                                        ))}
                                    </div>
                                </div>
                            ))}
                        </div>
                        <p className="mb-2 mt-4 text-sm text-muted-foreground">{t('endpoints.auth')}</p>
                        <div className="grid gap-2 sm:grid-cols-2">
                            {authForms(ph.key).map((form) => (
                                <code key={form} className="truncate rounded-xl border border-border/60 bg-muted/40 px-3 py-2 font-mono text-xs">{form}</code>
                            ))}
                        </div>
                    </Section>

                    <Section id="clients" icon={Cable} title={t('clients.title')}>
                        <p className="mb-3 text-sm text-muted-foreground">{t('clients.lead')}</p>
                        <Tabs defaultValue="claude">
                            <TabsList className="max-w-full flex-wrap justify-start group-data-[orientation=horizontal]/tabs:h-auto">
                                {snippets.map((snippet) => (
                                    <TabsTrigger key={snippet.id} value={snippet.id} className="flex-none">{snippet.label}</TabsTrigger>
                                ))}
                            </TabsList>
                            {snippets.map((snippet) => (
                                <TabsContent key={snippet.id} value={snippet.id} className="grid gap-3">
                                    <p className="text-xs leading-relaxed text-muted-foreground"><Rich text={t(`clients.${snippet.id}`)} /></p>
                                    {snippet.blocks.map((block) => <CodeBlock key={block.label} label={block.label} code={block.code} />)}
                                </TabsContent>
                            ))}
                        </Tabs>
                    </Section>

                    <Section id="quota" icon={Gauge} title={t('quota.title')}>
                        <p className="mb-3 text-sm leading-relaxed text-muted-foreground"><Rich text={t('quota.lead')} /></p>
                        <div className="grid gap-3 sm:grid-cols-2">
                            {quotaItems.map((item) => (
                                <div key={item.title} className="rounded-2xl border border-border/60 p-4">
                                    <div className="text-sm font-semibold">{item.title}</div>
                                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground"><Rich text={item.desc} /></p>
                                </div>
                            ))}
                        </div>
                        <div className="mt-3 flex gap-2.5 rounded-2xl bg-primary/8 p-4 text-xs leading-relaxed">
                            <Info className="mt-0.5 size-4 shrink-0 text-primary" />
                            <span><Rich text={t('quota.limited')} /></span>
                        </div>

                        <h3 className="mb-1.5 mt-6 text-sm font-semibold">{t('quota.queryTitle')}</h3>
                        <p className="mb-3 text-xs leading-relaxed text-muted-foreground"><Rich text={t('quota.queryLead')} /></p>
                        <div className="grid gap-3">
                            <CodeBlock label="shell" code={usageRequest(ph)} />
                            {/* 示例响应的行较长, 占满整行; 字段说明放在上方。 */}
                            <dl className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
                                {fields.map((field) => (
                                    <div key={field.name} className="rounded-2xl border border-border/60 px-3.5 py-2.5">
                                        <dt className="font-mono text-xs font-semibold">{field.name}</dt>
                                        <dd className="mt-0.5 text-xs text-muted-foreground"><Rich text={field.desc} /></dd>
                                    </div>
                                ))}
                            </dl>
                            <CodeBlock label="200 OK · application/json" code={usageResponse(ph)} className="[&_pre]:max-h-[26rem]" />
                        </div>
                    </Section>

                    <Section id="routing" icon={Route} title={t('routing.title')}>
                        <Bullets items={t.raw('routing.items') as string[]} />
                    </Section>

                    <Section id="data" icon={Database} title={t('data.title')}>
                        <Bullets items={t.raw('data.items') as string[]} />
                    </Section>

                    <Section id="faq" icon={HelpCircle} title={t('faq.title')}>
                        <div className="grid gap-3 md:grid-cols-2">
                            {faq.map((item) => (
                                <div key={item.q} className="rounded-2xl border border-border/60 p-4">
                                    <div className="text-sm font-semibold">{item.q}</div>
                                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground"><Rich text={item.a} /></p>
                                </div>
                            ))}
                        </div>
                    </Section>
                </div>

                <aside className="hidden xl:block">
                    <nav aria-label={t('toc')} className="sticky top-0 rounded-3xl border border-border/70 bg-card p-3 text-card-foreground shadow-xs">
                        <div className="px-2 pb-2 pt-1 text-xs font-semibold text-muted-foreground">{t('toc')}</div>
                        {SECTIONS.map(({ id, icon: Icon }) => (
                            <button
                                key={id}
                                type="button"
                                onClick={() => jump(id)}
                                aria-current={active === id ? 'location' : undefined}
                                className={cn(
                                    'flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-sm transition-colors',
                                    active === id ? 'bg-primary/12 font-semibold text-primary' : 'text-muted-foreground hover:bg-foreground/5 hover:text-foreground',
                                )}
                            >
                                <Icon className="size-4 shrink-0" />
                                <span className="truncate">{t(`${id}.title`)}</span>
                            </button>
                        ))}
                    </nav>
                </aside>
            </div>
        </div>
    );
}
