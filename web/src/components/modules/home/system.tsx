import type { ComponentType } from 'react';
import { Cpu, Layers, MemoryStick, Recycle, Server, Timer, Workflow } from 'lucide-react';
import { useTranslations } from 'use-intl';
import { useStatsSystem } from '@/api/stats';
import { Section } from './section';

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

    const items: { label: string; value: string; hint?: string; icon: ComponentType<{ className?: string }> }[] = data ? [
        {
            label: t('cpu'),
            value: data.cpu_percent < 0 ? t('unsupported') : `${data.cpu_percent.toFixed(1)}%`,
            hint: t('cores', { count: data.num_cpu }),
            icon: Cpu,
        },
        { label: t('memory'), value: formatBytes(data.memory_sys), icon: MemoryStick },
        { label: t('heap'), value: formatBytes(data.memory_heap), icon: Layers },
        { label: t('goroutines'), value: data.goroutines.toLocaleString(), icon: Workflow },
        { label: t('gc'), value: data.num_gc.toLocaleString(), icon: Recycle },
        { label: t('uptime'), value: formatUptime(data.uptime_seconds), icon: Timer },
    ] : [];

    return (
        <Section
            title={t('title')}
            icon={Server}
            actions={data && (
                <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <span className="relative flex size-2">
                        <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-500 opacity-60" />
                        <span className="relative inline-flex size-2 rounded-full bg-emerald-500" />
                    </span>
                    {t('running')}
                </span>
            )}
        >
            <dl className="grid grid-cols-2 gap-3 @md/home:grid-cols-3">
                {items.map((item) => (
                    <div key={item.label} className="min-w-0 rounded-2xl bg-muted/50 px-4 py-3.5">
                        <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
                            <item.icon className="size-3.5 shrink-0 text-primary" />
                            <span className="truncate">{item.label}</span>
                        </dt>
                        <dd className="mt-1.5 truncate text-lg font-semibold tabular-nums">
                            {item.value}
                            {item.hint && <span className="ml-1.5 text-[11px] font-normal text-muted-foreground">{item.hint}</span>}
                        </dd>
                    </div>
                ))}
            </dl>
        </Section>
    );
}
