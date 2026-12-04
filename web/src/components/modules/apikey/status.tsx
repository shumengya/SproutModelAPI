import { useTranslations } from 'use-intl';
import { cn } from '@/lib/utils';
import type { KeyStatus } from './format';

const TONE: Record<KeyStatus, string> = {
    active: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
    disabled: 'bg-muted text-muted-foreground',
    expired: 'bg-destructive/12 text-destructive',
    exhausted: 'bg-destructive/12 text-destructive',
    fiveHourExhausted: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
    dailyExhausted: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
    weeklyExhausted: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
    monthlyExhausted: 'bg-destructive/12 text-destructive',
};

// StatusBadge 是密钥状态的彩色标签。
export function StatusBadge({ status }: { status: KeyStatus }) {
    const t = useTranslations('apikey.status');
    return <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium', TONE[status])}>{t(status)}</span>;
}
