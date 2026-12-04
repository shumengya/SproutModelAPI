import type { APIKey, APIKeyUsageFormatted } from '@/api/apikey';
import { formatShortCount } from '@/lib/utils';

// money 写金额: 不足 1 分钱时两位小数会显示成 0.00, 改显示四位。
export const money = (value: number) => `$${value > 0 && value < 0.01 ? value.toFixed(4) : value.toFixed(2)}`;

// count 把计数写成短文本, 千以下显示整数。
export const count = (value: number) => {
    const { value: text, unit } = formatShortCount(value);
    return `${text}${unit}`;
};

// maskKey 只露出密钥的头尾, 列表上不展示完整明文。
export const maskKey = (key: string) => (key.length > 14 ? `${key.slice(0, 7)}…${key.slice(-4)}` : key);

export type KeyStatus = 'active' | 'disabled' | 'expired' | 'exhausted' | 'fiveHourExhausted' | 'dailyExhausted' | 'weeklyExhausted' | 'monthlyExhausted';

// keyStatus 按后端拦截请求的先后判断密钥此刻能否使用。
export function keyStatus(apiKey: APIKey, usage: APIKeyUsageFormatted | undefined, now: number): KeyStatus {
    if (!apiKey.enabled) return 'disabled';
    if (apiKey.expire_at && apiKey.expire_at * 1000 < now) return 'expired';
    if (apiKey.max_cost && (usage?.total.total_cost.raw ?? 0) >= apiKey.max_cost) return 'exhausted';
    const quota = usage?.quota;
    if (!quota) return 'active';
    if (apiKey.five_hour_max_cost && quota.five_hour_cost >= apiKey.five_hour_max_cost) return 'fiveHourExhausted';
    if (apiKey.daily_max_cost && quota.day_cost >= apiKey.daily_max_cost) return 'dailyExhausted';
    if (apiKey.weekly_max_cost && quota.week_cost >= apiKey.weekly_max_cost) return 'weeklyExhausted';
    if (apiKey.monthly_max_cost && quota.month_cost >= apiKey.monthly_max_cost) return 'monthlyExhausted';
    return 'active';
}

// QuotaLimit 是一项设了上限的限制此刻的占用。
export interface QuotaLimit {
    key: 'fiveHour' | 'dailyCost' | 'weeklyCost' | 'monthlyCost' | 'totalCost' | 'concurrency' | 'rpm';
    used: number;
    limit: number;
    money: boolean;
    resetAt?: number; // Unix 秒。
}

// quotaLimits 列出密钥设了上限的各项限制, 按占用比例从高到低排, 列表行只显示最紧的一项。
export function quotaLimits(apiKey: APIKey, usage: APIKeyUsageFormatted | undefined): QuotaLimit[] {
    const quota = usage?.quota;
    const items: (QuotaLimit | null)[] = [
        apiKey.five_hour_max_cost ? { key: 'fiveHour', used: quota?.five_hour_cost ?? 0, limit: apiKey.five_hour_max_cost, money: true, resetAt: quota?.five_hour_reset_at || undefined } : null,
        apiKey.daily_max_cost ? { key: 'dailyCost', used: quota?.day_cost ?? 0, limit: apiKey.daily_max_cost, money: true, resetAt: quota?.day_reset_at } : null,
        apiKey.weekly_max_cost ? { key: 'weeklyCost', used: quota?.week_cost ?? 0, limit: apiKey.weekly_max_cost, money: true, resetAt: quota?.week_reset_at } : null,
        apiKey.monthly_max_cost ? { key: 'monthlyCost', used: quota?.month_cost ?? 0, limit: apiKey.monthly_max_cost, money: true, resetAt: quota?.month_reset_at } : null,
        apiKey.max_cost ? { key: 'totalCost', used: usage?.total.total_cost.raw ?? 0, limit: apiKey.max_cost, money: true } : null,
        apiKey.max_concurrency ? { key: 'concurrency', used: usage?.inflight ?? 0, limit: apiKey.max_concurrency, money: false } : null,
        apiKey.rpm_limit ? { key: 'rpm', used: usage?.rpm ?? 0, limit: apiKey.rpm_limit, money: false } : null,
    ];
    return items.filter((item): item is QuotaLimit => item !== null).sort((a, b) => b.used / b.limit - a.used / a.limit);
}
