import { useEffect, useState } from 'react';
import { CircleCheck } from 'lucide-react';
import { useTranslations } from 'use-intl';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

// useRuntimeClock 提供共享倒计时当前时间，到 deadline 后停表。
export function useRuntimeClock(deadline: number) {
    const [now, setNow] = useState(() => Date.now());

    useEffect(() => {
        let timer = 0;
        const tick = () => {
            const next = Date.now();
            setNow(next);
            if (next >= deadline) window.clearInterval(timer);
        };
        // 依赖变化后先异步校正一次，避免上一轮倒计时结束后残留的旧时间参与判断。
        const immediate = window.setTimeout(tick, 0);
        if (Date.now() < deadline) timer = window.setInterval(tick, 1000);

        return () => {
            window.clearTimeout(immediate);
            window.clearInterval(timer);
        };
    }, [deadline]);

    return now;
}

// MemberStatusProps 描述一个候选或渠道的冷却、亲和与承载状态。
interface MemberStatusProps {
    cooldownUntil: number; // 冷却截止 Unix 毫秒时间，0 表示未冷却。
    affinityUntil: number; // 亲和截止 Unix 毫秒时间，0 表示无亲和。
    active: boolean; // 是否正在承载请求。
    now: number; // 所属列表共享的当前 Unix 毫秒时间。
    activeClassName?: string; // 调整承载图标在不同列表中的间距。
}

// MemberStatus 展示冷却、亲和倒计时或承载中圆点，冷却优先。
export function MemberStatus({ cooldownUntil, affinityUntil, active, now, activeClassName }: MemberStatusProps) {
    const t = useTranslations('group.card');

    if (now < cooldownUntil || (active && now < affinityUntil)) {
        const cooling = now < cooldownUntil;
        const deadline = cooling ? cooldownUntil : affinityUntil;
        const label = t(cooling ? 'cooling' : 'affinity', { seconds: Math.ceil((deadline - now) / 1000) });

        return (
            <Badge
                variant="outline"
                className={cn(
                    'shrink-0 px-1.5 py-0 text-[10px] font-medium',
                    cooling
                        ? 'border-orange-500/30 bg-orange-500/10 text-orange-600 dark:text-orange-400'
                        : 'border-cyan-500/30 bg-cyan-500/10 text-cyan-600 dark:text-cyan-400'
                )}
            >
                {label}
            </Badge>
        );
    }

    return active ? (
        <span aria-hidden="true" className={cn('inline-flex shrink-0 text-primary', activeClassName)}>
            <CircleCheck className="size-4" />
        </span>
    ) : null;
}
