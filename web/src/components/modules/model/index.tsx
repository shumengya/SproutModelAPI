import { useMemo } from 'react';
import { ArrowUpAZ } from 'lucide-react';
import { useTranslations } from 'use-intl';
import { useModelList } from '@/api/model';
import { useChannelStats } from '@/api/channel';
import { PageActions, usePageActionsStore } from '@/components/common/PageActions';
import { ModelItem } from './Item';
import { CreateDialogContent } from './Create';
import { VirtualizedGrid } from '@/components/common/VirtualizedGrid';

// ModelActions 向稳定顶栏提供模型页面的搜索、视图选项和创建入口。
export function ModelActions() {
    const t = useTranslations('toolbar');
    const searchTerm = usePageActionsStore((state) => state.searchTerms.model || '');
    const layout = usePageActionsStore((state) => state.layouts.model || 'grid');
    const sortOrder = usePageActionsStore((state) => state.sortOrders.model === 'desc' ? 'desc' : 'asc');
    const filter = usePageActionsStore((state) => state.modelFilter);
    const setSearchTerm = usePageActionsStore((state) => state.setSearchTerm);
    const setLayout = usePageActionsStore((state) => state.setLayout);
    const setSort = usePageActionsStore((state) => state.setSort);
    const setFilter = usePageActionsStore((state) => state.setModelFilter);

    return (
        <PageActions
            searchTerm={searchTerm}
            onSearchTermChange={(value) => setSearchTerm('model', value)}
            layout={layout}
            onLayoutChange={(value) => setLayout('model', value)}
            sortOptions={[
                { value: 'asc', label: t('popover.nameAsc'), icon: ArrowUpAZ },
                { value: 'desc', label: t('popover.nameDesc'), icon: ArrowUpAZ },
            ]}
            sortValue={sortOrder}
            onSortChange={(value) => {
                if (value === 'asc' || value === 'desc') setSort('model', value);
            }}
            filterOptions={[
                { value: 'all', label: t('popover.filter.model.all') },
                { value: 'priced', label: t('popover.filter.model.priced') },
                { value: 'free', label: t('popover.filter.model.free') },
            ]}
            filterValue={filter}
            onFilterChange={(value) => {
                if (value === 'all' || value === 'priced' || value === 'free') setFilter(value);
            }}
        >
            <CreateDialogContent />
        </PageActions>
    );
}

const EMPTY: string[] = [];

// Model 渲染模型列表正文。
export function Model() {
    const { data: models } = useModelList();
    const { data: channelStats } = useChannelStats();
    // 价格按小写的对外模型名记, 渠道模型名大小写不一, 统一小写后再对应。
    const channelsByModel = useMemo(() => {
        const map = new Map<string, string[]>();
        for (const channel of channelStats ?? []) {
            for (const channelModel of channel.models) {
                const key = channelModel.model_name.toLowerCase();
                const names = map.get(key) ?? [];
                if (!names.includes(channel.channel_name)) names.push(channel.channel_name);
                map.set(key, names);
            }
        }
        return map;
    }, [channelStats]);
    const searchTerm = usePageActionsStore((state) => state.searchTerms.model || '');
    const layout = usePageActionsStore((state) => state.layouts.model || 'grid');
    const sortOrder = usePageActionsStore((state) => state.sortOrders.model === 'desc' ? 'desc' : 'asc');
    const filter = usePageActionsStore((state) => state.modelFilter);

    const sortedModels = useMemo(() => {
        if (!models) return [];
        // 未定价的排在最前: 它们的请求都按 0 元计费, 混在几十个模型里最容易被漏掉。
        const unpriced = (m: (typeof models)[number]) => m.input + m.output + m.cache_read + m.cache_write + m.per_request === 0;
        return [...models].sort((a, b) => {
            if (unpriced(a) !== unpriced(b)) return unpriced(a) ? -1 : 1;
            return sortOrder === 'asc' ? a.name.localeCompare(b.name) : b.name.localeCompare(a.name);
        });
    }, [models, sortOrder]);

    const visibleModels = useMemo(() => {
        const term = searchTerm.toLowerCase().trim();
        const byName = !term ? sortedModels : sortedModels.filter((m) => m.name.toLowerCase().includes(term));
        const hasPricing = (model: (typeof byName)[number]) =>
            model.input + model.output + model.cache_read + model.cache_write > 0;

        if (filter === 'priced') {
            return byName.filter(hasPricing);
        }
        if (filter === 'free') {
            return byName.filter((m) => !hasPricing(m));
        }

        return byName;
    }, [sortedModels, searchTerm, filter]);

    return (
        <VirtualizedGrid
            items={visibleModels}
            layout={layout}
            columns={{ default: 1, md: 2, lg: 3, xl: 4 }}
            estimateItemHeight={112}
            getItemKey={(model) => `model-${model.name}`}
            renderItem={(model) => <ModelItem model={model} layout={layout} channels={channelsByModel.get(model.name.toLowerCase()) ?? EMPTY} />}
        />
    );
}
