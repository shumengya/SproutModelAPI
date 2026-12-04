import type { ReactNode } from 'react';
import { Cpu, Layers, MemoryStick, Recycle, Timer, Workflow } from 'lucide-react';
import { useTranslations } from 'use-intl';
import { useStatsSystem } from '@/api/stats';

// formatBytes 按 1024 进制把字节数写成 MB / GB。
const formatBytes = (bytes: number) => bytes >= 1 << 30
    ? `${(bytes / (1 << 30)).toFixed(2)} GB`
    : `${(bytes / (1 << 20)).toFixed(1)} MB`;

// formatUptime 把运行秒数写成 "3d 4h" 一类, 只保留最大的两级。
const formatUptime = (seconds: number) => {
    const units: [number, string][] = [[86400, 'd'], [3600, 'h'], [60, 'm'], [1, 's']];
    const parts: string[] = [];
    let rest = Math.floor(seconds);
    for (const [size, unit] of units) {
        if (rest < size && parts.length === 0 && size > 1) continue;
        parts.push(`${Math.floor(rest / size)}${unit}`);
        rest %= size;
        if (parts.length === 2) break;
    }
    return parts.join(' ');
};

// SystemStatus 展示网关进程的 CPU, 内存, goroutine 与运行时长, 每 5 秒刷新。
export function SystemStatus() {
    const t = useTranslations('home.system');
    const { data } = useStatsSystem();

    const items: { label: string; value: string; hint?: string; icon: ReactNode }[] = data ? [
        {
            label: t('cpu'),
            value: data.cpu_percent < 0 ? t('unsupported') : `${data.cpu_percent.toFixed(1)}%`,
            hint: t('cores', { count: data.num_cpu }),
            icon: <Cpu className="size-4" />,
        },
        { label: t('memory'), value: formatBytes(data.memory_sys), icon: <MemoryStick className="size-4" /> },
        { label: t('heap'), value: formatBytes(data.memory_heap), icon: <Layers className="size-4" /> },
        { label: t('goroutines'), value: data.goroutines.toLocaleString(), icon: <Workflow className="size-4" /> },
        { label: t('gc'), value: data.num_gc.toLocaleString(), icon: <Recycle className="size-4" /> },
        { label: t('uptime'), value: formatUptime(data.uptime_seconds), icon: <Timer className="size-4" /> },
    ] : [];

    return (
        <section className="rounded-3xl border border-border bg-card p-4 text-card-foreground">
            <h3 className="mb-3 text-base font-semibold">{t('title')}</h3>
            <dl className="grid grid-cols-2 gap-3 @md/home:grid-cols-3">
                {items.map((item) => (
                    <div key={item.label} className="flex min-w-0 items-center gap-2.5 rounded-2xl border border-border/60 bg-background/60 p-3">
                        <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">{item.icon}</div>
                        <div className="min-w-0">
                            <dt className="truncate text-xs text-muted-foreground">{item.label}</dt>
                            <dd className="truncate text-base font-semibold tabular-nums">
                                {item.value}
                                {item.hint && <span className="ml-1 text-[11px] font-normal text-muted-foreground">{item.hint}</span>}
                            </dd>
                        </div>
                    </div>
                ))}
            </dl>
        </section>
    );
}
