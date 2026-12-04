import { Fragment } from 'react';
import { useTranslations } from 'use-intl';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { ChartMetric, MetricKey } from './store';

const DEFAULT_OPTIONS: MetricKey[] = ['cost', 'count', 'tokens'];

// MetricTabs 渲染以 / 分隔的统计维度切换, 供趋势图和排行榜共用; 趋势图另有成功率一项, 由 options 传入。
export function MetricTabs<T extends string = MetricKey>({ value, onChange, options = DEFAULT_OPTIONS as T[] }: {
    value: T;
    onChange: (value: T) => void;
    options?: T[];
}) {
    const t = useTranslations('home.metric');

    return (
        <Tabs value={value} onValueChange={(next) => onChange(next as T)}>
            <TabsList variant="text" className="p-0">
                {/* 首尾只留内侧内边距, 使 / 分隔号与文字贴合。 */}
                {options.map((key, index) => [key, index === 0 ? 'pr-0' : index === options.length - 1 ? 'pl-0' : 'px-0'] as const).map(([key, padding], index) => (
                    <Fragment key={key}>
                        {index > 0 && (
                            <span aria-hidden="true" className="mx-1 inline-flex h-full -translate-y-px items-center text-sm font-medium leading-none text-muted-foreground/50">/</span>
                        )}
                        <TabsTrigger value={key} className={padding}>{t(key as ChartMetric)}</TabsTrigger>
                    </Fragment>
                ))}
            </TabsList>
        </Tabs>
    );
}
