import { formatShortCount } from '@/lib/utils';

// money 写金额: 不足 1 分钱时两位小数会显示成 0.00, 改显示四位。
export const money = (value: number) => `$${value > 0 && value < 0.01 ? value.toFixed(4) : value.toFixed(2)}`;

// count 把计数写成短文本, 千以下显示整数。
export const count = (value: number) => {
    const { value: text, unit } = formatShortCount(value);
    return `${text}${unit}`;
};
