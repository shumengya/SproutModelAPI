import { useMemo, useState, type Dispatch, type SetStateAction } from 'react';
import { Search } from 'lucide-react';
import { useTranslations } from 'use-intl';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { ProtocolBadges } from '@/components/common/ProtocolBadges';
import { cn } from '@/lib/utils';
import { ALL_PROTOCOLS } from './detect';
import type { ModelProbe, PickerState } from './probe';
import type { ChannelFormState } from './state';

// PRESELECT_LIMIT 内的新模型默认全选: 小渠道一般就是要全部加入; 超过则默认不选, 免得一点确定就加进几百个。
const PRESELECT_LIMIT = 30;

// ModelPicker 是拉取结果的选择弹窗: 覆盖在渠道表单之上, 用户挑选要加入的模型并决定是否立即检测协议。
// 不用浏览器级模态: 表单本身就在弹窗里, 再叠一层门户会抢焦点与滚动; 盖在表单区域内即可。
export function ModelPicker({ probe, picker, state, setState }: {
    probe: ModelProbe;
    picker: PickerState;
    state: ChannelFormState;
    setState: Dispatch<SetStateAction<ChannelFormState>>;
}) {
    const t = useTranslations('channel.form');
    // 已在表单里, 或已被某个对外名称映射过去的上游模型, 不能重复加入。
    const existing = useMemo(() => new Set([...state.models, ...Object.values(state.upstreams)]), [state.models, state.upstreams]);
    const fresh = useMemo(() => picker.fetched.filter((m) => !existing.has(m.name)), [picker.fetched, existing]);
    const [selected, setSelected] = useState<Set<string>>(() =>
        new Set(fresh.length <= PRESELECT_LIMIT ? fresh.map((m) => m.name) : []));
    const [keyword, setKeyword] = useState('');
    const [onlyFresh, setOnlyFresh] = useState(true);
    const [autoDetect, setAutoDetect] = useState(true);

    const term = keyword.trim().toLowerCase();
    const visible = (onlyFresh ? fresh : picker.fetched).filter((m) => !term || m.name.toLowerCase().includes(term));
    const visibleFresh = visible.filter((m) => !existing.has(m.name));
    const allVisibleSelected = visibleFresh.length > 0 && visibleFresh.every((m) => selected.has(m.name));
    const requestCount = selected.size * ALL_PROTOCOLS.length;

    const toggle = (name: string) => setSelected((prev) => {
        const next = new Set(prev);
        if (!next.delete(name)) next.add(name);
        return next;
    });
    // 全选只作用于当前搜索结果, 便于"搜 claude 再全选"这类按系列挑选的用法。
    const toggleVisible = () => setSelected((prev) => {
        const next = new Set(prev);
        for (const m of visibleFresh) {
            if (allVisibleSelected) next.delete(m.name);
            else next.add(m.name);
        }
        return next;
    });

    return (
        <div className="absolute inset-0 z-20 flex flex-col gap-3 rounded-xl bg-card p-1">
            <div className="flex items-center justify-between gap-2 shrink-0">
                <div className="min-w-0">
                    <p className="text-sm font-medium">{t('modelPickerTitle', { key: picker.keyName })}</p>
                    <p className="text-xs text-muted-foreground">
                        {t('modelPickerSummary', { total: picker.fetched.length, fresh: fresh.length, selected: selected.size })}
                    </p>
                </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
                <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                    <Input
                        autoFocus
                        value={keyword}
                        onChange={(e) => setKeyword(e.target.value)}
                        placeholder={t('modelPickerSearch')}
                        className="h-8 rounded-lg pl-8 text-sm"
                    />
                </div>
                <label className="flex shrink-0 cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
                    <Checkbox checked={onlyFresh} onCheckedChange={(v) => setOnlyFresh(v === true)} />
                    {t('modelPickerOnlyFresh')}
                </label>
                <Button type="button" variant="secondary" size="sm" className="h-8 rounded-lg text-xs" disabled={visibleFresh.length === 0} onClick={toggleVisible}>
                    {allVisibleSelected ? t('modelPickerUnselectVisible') : t('modelPickerSelectVisible', { count: visibleFresh.length })}
                </Button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain rounded-xl border border-border">
                {visible.length === 0 ? (
                    <p className="px-3 py-6 text-center text-sm text-muted-foreground">{t('modelPickerEmpty')}</p>
                ) : visible.map((m) => {
                    const added = existing.has(m.name);
                    return (
                        <label
                            key={m.name}
                            className={cn(
                                'flex items-center gap-2 border-b border-border/60 px-3 py-1.5 last:border-0',
                                added ? 'opacity-50' : 'cursor-pointer hover:bg-muted/40'
                            )}
                        >
                            <Checkbox checked={added || selected.has(m.name)} disabled={added} onCheckedChange={() => toggle(m.name)} />
                            <span className="min-w-0 flex-1 truncate text-sm">{m.name}</span>
                            {added && <span className="shrink-0 text-[11px] text-muted-foreground">{t('modelPickerAlreadyAdded')}</span>}
                            {/* 拉取接口能通的协议, 只作参考: 实际是否支持以检测为准。 */}
                            <ProtocolBadges protocols={m.protocols} className="shrink-0 opacity-70" />
                        </label>
                    );
                })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
                <label className="flex cursor-pointer items-center gap-1.5 text-xs">
                    <Checkbox checked={autoDetect} onCheckedChange={(v) => setAutoDetect(v === true)} />
                    <span>{t('modelPickerAutoDetect')}</span>
                    <span className="text-muted-foreground">
                        {autoDetect ? t('modelPickerDetectCost', { count: requestCount }) : t('modelPickerNoDetectHint')}
                    </span>
                </label>
                <div className="flex gap-2">
                    <Button type="button" variant="secondary" className="h-8 rounded-lg px-3 text-sm" onClick={probe.cancel}>
                        {t('cancel')}
                    </Button>
                    <Button
                        type="button"
                        className="h-8 rounded-lg px-3 text-sm"
                        disabled={selected.size === 0}
                        onClick={() => probe.confirm(state, setState, [...selected], autoDetect)}
                    >
                        {t('modelPickerConfirm', { count: selected.size })}
                    </Button>
                </div>
            </div>
        </div>
    );
}
