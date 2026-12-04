import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { StatsRange } from '@/api/stats';

// 首页各处共用的统计维度: 金额, 次数, Token。
export type MetricKey = 'cost' | 'count' | 'tokens';

// 趋势图除三项统计维度外还能看成功率与失败次数; 排行榜只用前三项。
export type ChartMetric = MetricKey | 'success' | 'failed';

// 趋势与概况的时间粒度; 近 24 小时只按小时, 近 30 天只按天, 近 7 天两者可选。
export type StatsGranularity = 'hour' | 'day';

// 首页各区块的视图选项, 除渠道名模糊开关外均持久化到 localStorage。
interface HomeViewState {
    channelRankSortMode: MetricKey; // 渠道排行榜的排序维度。
    modelRankSortMode: MetricKey; // 模型排行榜的排序维度。
    chartMetricType: ChartMetric; // 趋势图展示的指标。
    statsRange: StatsRange; // 概况与趋势图共用的时间区间。
    statsGranularity: StatsGranularity; // 近 7 天时的时间粒度。
    isChannelNameHidden: boolean; // 是否模糊渠道名称, 分享图跟随此状态, 不持久化。
    setChannelRankSortMode: (value: MetricKey) => void;
    setModelRankSortMode: (value: MetricKey) => void;
    setChartMetricType: (value: ChartMetric) => void;
    setStatsRange: (value: StatsRange) => void;
    setStatsGranularity: (value: StatsGranularity) => void;
    setChannelNameHidden: (value: boolean) => void;
}

export const useHomeViewStore = create<HomeViewState>()(
    persist(
        (set) => ({
            channelRankSortMode: 'cost',
            modelRankSortMode: 'cost',
            chartMetricType: 'cost',
            statsRange: '24h',
            statsGranularity: 'day',
            isChannelNameHidden: false,
            setChannelRankSortMode: (value) => set({ channelRankSortMode: value }),
            setModelRankSortMode: (value) => set({ modelRankSortMode: value }),
            setChartMetricType: (value) => set({ chartMetricType: value }),
            setStatsRange: (value) => set({ statsRange: value }),
            setStatsGranularity: (value) => set({ statsGranularity: value }),
            setChannelNameHidden: (value) => set({ isChannelNameHidden: value }),
        }),
        {
            name: 'home-view-options-storage',
            storage: createJSONStorage(() => localStorage),
            partialize: (state) => ({
                channelRankSortMode: state.channelRankSortMode,
                modelRankSortMode: state.modelRankSortMode,
                chartMetricType: state.chartMetricType,
                statsRange: state.statsRange,
                statsGranularity: state.statsGranularity,
            }),
        }
    )
);
