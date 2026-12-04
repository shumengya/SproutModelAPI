import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}


function formatNumber(num: number | undefined, compare: number[], units: string[]): { value: string, unit: string } {
  if (num === undefined) return { value: "0.00", unit: units[0] };
  else if (num >= compare[0]) return { value: (num / compare[0]).toFixed(2), unit: units[1] };
  else if (num >= compare[1]) return { value: (num / compare[1]).toFixed(2), unit: units[2] };
  else if (num >= compare[2]) return { value: (num / compare[2]).toFixed(2), unit: units[3] };
  else if (num >= compare[3]) return { value: (num / compare[3]).toFixed(2), unit: units[4] };
  else return { value: (num).toFixed(2), unit: units[5] };
}

export function formatCount(num: number | undefined): { raw: number, formatted: { value: string, unit: string } } {
  return {
    raw: num ?? 0,
    formatted: formatNumber(num, [1000000000, 1000000, 1000, 1], ['', 'B', 'M', 'K', '', '']),
  };
}
export function formatMoney(num: number | undefined): { raw: number, formatted: { value: string, unit: string } } {
  return {
    raw: num ?? 0,
    formatted: formatNumber(num, [1000000000, 1000000, 1000, 1], ['$', 'B$', 'M$', 'K$', '$', '$']),
  };
}

export function formatTime(ms: number | undefined): { raw: number, formatted: { value: string, unit: string } } {
  return {
    raw: ms ?? 0,
    formatted: formatNumber(ms, [86400000, 3600000, 60000, 1000], ['', 'd', 'h', 'm', 's', 'ms']),
  };
}
// formatLatency 把平均耗时 (毫秒) 格式化为短文本; 平均值的小数毫秒没有意义, 一秒以内取整。
export function formatLatency(ms: number | null): string {
  if (ms === null) return "-";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(2)}s`;
  return `${(ms / 60000).toFixed(1)}m`;
}

// latencyTone 按 500ms / 1s / 2s 分段给耗时着色: 越慢越偏红。
export function latencyTone(ms: number | null): string {
  if (ms === null) return "text-muted-foreground";
  if (ms < 500) return "text-emerald-600 dark:text-emerald-400";
  if (ms < 1000) return "text-lime-600 dark:text-lime-400";
  if (ms < 2000) return "text-amber-600 dark:text-amber-400";
  return "text-red-600 dark:text-red-400";
}

// formatRelativeTime 把 Unix 秒格式化为相对现在的时间, 如 "3 分钟前"。
export function formatRelativeTime(unixSeconds: number, now: number, locale: string): string {
  const diff = Math.round(unixSeconds - now / 1000);
  const abs = Math.abs(diff);
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  if (abs < 60) return rtf.format(diff, "second");
  if (abs < 3600) return rtf.format(Math.round(diff / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), "hour");
  return rtf.format(Math.round(diff / 86400), "day");
}

// formatShortCount 把计数写成短文本: 千以下的整数原样显示 (避免 "878.00"), 更大的写成 1.23K 一类。
export function formatShortCount(value: number): { value: string, unit: string } {
  if (value < 1000 && Number.isInteger(value)) return { value: String(value), unit: "" };
  return formatCount(value).formatted;
}
