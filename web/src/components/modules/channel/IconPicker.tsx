import { useState } from 'react';
import { Ban } from 'lucide-react';
import { useTranslations } from 'use-intl';
import { BRAND_ICONS, getBrandIcon } from '@/lib/brand-icons';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

// ChannelIcon 渲染渠道图标; 未设置或 id 已不在图标表里时显示名称首字, 卡片排版不因有无图标而错位。
export function ChannelIcon({ icon, name, className }: { icon: string; name: string; className?: string }) {
    const brand = getBrandIcon(icon);
    if (brand) {
        return <brand.Icon aria-hidden="true" className={cn('shrink-0', brand.className, className)} />;
    }
    return (
        <span
            aria-hidden="true"
            className={cn('flex shrink-0 items-center justify-center rounded-lg bg-muted text-sm font-semibold uppercase text-muted-foreground', className)}
        >
            {name.trim().charAt(0) || '?'}
        </span>
    );
}

// IconPicker 以弹出网格选择渠道图标, 第一格为不设图标。
export function IconPicker({ value, name, onChange }: { value: string; name: string; onChange: (icon: string) => void }) {
    const t = useTranslations('channel.form');
    const [open, setOpen] = useState(false);
    const select = (icon: string) => {
        onChange(icon);
        setOpen(false);
    };

    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
                <button
                    type="button"
                    aria-label={t('icon')}
                    title={t('icon')}
                    className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-border bg-muted/20 transition-colors hover:bg-muted/40"
                >
                    <ChannelIcon icon={value} name={name} className="size-5" />
                </button>
            </PopoverTrigger>
            <PopoverContent align="start" sideOffset={8} className="w-80 rounded-2xl border-border/60 bg-card p-2 shadow-xl">
                <div className="grid max-h-64 grid-cols-7 gap-1 overflow-y-auto overscroll-contain">
                    <button
                        type="button"
                        title={t('iconNone')}
                        onClick={() => select('')}
                        className={cn('flex size-9 items-center justify-center rounded-lg transition-colors hover:bg-muted', value === '' && 'bg-muted ring-2 ring-primary/60')}
                    >
                        <Ban className="size-4 text-muted-foreground" />
                    </button>
                    {BRAND_ICONS.map((brand) => (
                        <button
                            key={brand.id}
                            type="button"
                            title={brand.label}
                            onClick={() => select(brand.id)}
                            className={cn('flex size-9 items-center justify-center rounded-lg transition-colors hover:bg-muted', value === brand.id && 'bg-muted ring-2 ring-primary/60')}
                        >
                            <brand.Icon aria-hidden="true" className={cn('size-5', brand.className)} />
                        </button>
                    ))}
                </div>
            </PopoverContent>
        </Popover>
    );
}
