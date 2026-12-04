import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { CopyIconButton } from '@/components/common/CopyButton';
import { cn } from '@/lib/utils';

// 文案里的接口、路径、请求头等按代码样式显示; 文案在三种语言里共用这些写法, 不必在翻译里标记。
const CODE_TOKENS = /(GET \/v1\/\w+|\/v1\b|data\/logs\/\S+?\.json\.gz|Retry-After|Ctrl\+C|SIGTERM|kill -9|ANTHROPIC_API_KEY|SPROUT_API_KEY|wire_api|base_url|~\/\.\w+\/[\w.]+|%USERPROFILE%\\\S+?\.json|claude-sonnet-5[.-]5|default|models\.dev|null|:streamGenerateContent)/;

export function Rich({ text }: { text: string }) {
    return text.split(CODE_TOKENS).map((part, i) =>
        i % 2 === 1 ? <code key={i} className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-[0.85em] text-foreground">{part}</code> : part,
    );
}

export function Section({ id, icon: Icon, title, children }: { id: string; icon: LucideIcon; title: string; children: ReactNode }) {
    return (
        <section id={`docs-${id}`} data-docs-section={id} className="scroll-mt-2 rounded-3xl border border-border/70 bg-card p-5 text-card-foreground shadow-xs md:p-6">
            <h2 className="mb-4 flex items-center gap-2.5 text-lg font-bold">
                <span className="flex size-8 items-center justify-center rounded-xl bg-primary/12 text-primary">
                    <Icon className="size-4" />
                </span>
                {title}
            </h2>
            {children}
        </section>
    );
}

export function CodeBlock({ code, label, className }: { code: string; label?: string; className?: string }) {
    return (
        <div className={cn('relative min-w-0 overflow-hidden rounded-2xl border border-border/70 bg-muted/40', className)}>
            {label && <div className="border-b border-border/60 px-4 py-2 font-mono text-[11px] text-muted-foreground">{label}</div>}
            <CopyIconButton
                text={code}
                className={cn(
                    'absolute right-2 flex size-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-background hover:text-foreground',
                    label ? 'top-1' : 'top-2',
                )}
                copyIconClassName="size-3.5"
                checkIconClassName="size-3.5"
            />
            <pre className={cn('overflow-x-auto px-4 py-3 font-mono text-[12px] leading-relaxed', !label && 'pr-11')}>
                <code>{code}</code>
            </pre>
        </div>
    );
}

export function Bullets({ items }: { items: string[] }) {
    return (
        <ul className="grid gap-2.5 text-sm leading-relaxed text-muted-foreground">
            {items.map((item) => (
                <li key={item} className="flex gap-2.5">
                    <span className="mt-2 size-1.5 shrink-0 rounded-full bg-primary/60" />
                    <span><Rich text={item} /></span>
                </li>
            ))}
        </ul>
    );
}
