import { useTranslations } from 'use-intl';
import type { ChartMetric, MetricKey } from './store';
import { Segmented } from './section';

const DEFAULT_OPTIONS: MetricKey[] = ['cost', 'count', 'tokens'];

// MetricTabs 渲染统计维度切换, 供趋势图和排行榜共用; 趋势图另有成功率与失败两项, 由 options 传入。
export function MetricTabs<T extends ChartMetric = MetricKey>({ value, onChange, options = DEFAULT_OPTIONS as T[] }: {
    value: T;
    onChange: (value: T) => void;
    options?: T[];
}) {
    const t = useTranslations('home.metric');
    return <Segmented options={options} value={value} onChange={onChange} label={(key) => t(key as ChartMetric)} />;
}
