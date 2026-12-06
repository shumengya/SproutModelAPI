import { PROTOCOL_LABELS, Protocol } from '@/api/channel';
import { cn } from '@/lib/utils';

// 协议标签按厂商区分颜色, 一眼可分 OpenAI 系, Anthropic 与 Gemini。
const PROTOCOL_COLORS: Record<number, string> = {
    [Protocol.OpenAIChatCompletion]: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
    [Protocol.OpenAIResponse]: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
    [Protocol.AnthropicMessage]: 'border-orange-500/30 bg-orange-500/10 text-orange-700 dark:text-orange-300',
    [Protocol.GeminiContents]: 'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300',
    [Protocol.OpenAIImage]: 'border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300',
};

// ProtocolBadges 列出协议位掩码中包含的协议; 掩码为 0 时显示 emptyText。
export function ProtocolBadges({ protocols, emptyText, className }: {
    protocols: number;
    emptyText?: string;
    className?: string;
}) {
    const items = PROTOCOL_LABELS.filter(({ bit }) => (protocols & bit) !== 0);
    if (items.length === 0) {
        return emptyText ? <span className={cn('text-xs text-muted-foreground', className)}>{emptyText}</span> : null;
    }
    return (
        <span className={cn('flex flex-wrap items-center gap-1', className)}>
            {items.map(({ bit, label }) => (
                <span
                    key={bit}
                    className={cn('rounded-md border px-1.5 text-[10px] font-medium leading-4', PROTOCOL_COLORS[bit])}
                >
                    {label}
                </span>
            ))}
        </span>
    );
}
