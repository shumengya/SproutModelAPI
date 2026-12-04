import type { ComponentType, ReactNode } from 'react';
import { cn } from '@/lib/utils';

// Section 是首页各区块共用的卡片外壳: 统一的圆角, 内边距和带图标的标题行, 标题右侧放切换控件。
export function Section({ title, icon: Icon, actions, className, children }: {
    title?: string;
    icon?: ComponentType<{ className?: string }>;
    actions?: ReactNode;
    className?: string;
    children: ReactNode;
}) {
    return (
        <section className={cn('rounded-3xl border border-border/70 bg-card p-5 text-card-foreground shadow-xs', className)}>
            {(title || actions) && (
                <header className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                    {title && (
                        <h3 className="flex items-center gap-2 text-sm font-semibold">
                            {Icon && (
                                <span className="flex size-7 items-center justify-center rounded-lg bg-primary/10 text-primary">
                                    <Icon className="size-4" />
                                </span>
                            )}
                            {title}
                        </h3>
                    )}
                    {actions}
                </header>
            )}
            {children}
        </section>
    );
}

// Segmented 是胶囊形的单选切换, 选中项浮起为卡片色; 不可选的项置灰。
export function Segmented<T extends string>({ options, value, onChange, label, isDisabled }: {
    options: readonly T[];
    value: T;
    onChange: (value: T) => void;
    label: (value: T) => string;
    isDisabled?: (value: T) => boolean;
}) {
    return (
        <div role="radiogroup" className="inline-flex shrink-0 items-center rounded-full bg-muted p-0.5">
            {options.map((option) => (
                <button
                    key={option}
                    type="button"
                    role="radio"
                    aria-checked={value === option}
                    disabled={isDisabled?.(option)}
                    onClick={() => onChange(option)}
                    className={cn(
                        'rounded-full px-3 py-1 text-xs font-medium whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-40',
                        value === option
                            ? 'bg-card text-foreground shadow-sm'
                            : 'text-muted-foreground hover:text-foreground',
                    )}
                >
                    {label(option)}
                </button>
            ))}
        </div>
    );
}
