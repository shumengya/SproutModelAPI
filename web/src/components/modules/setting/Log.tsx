import { useEffect, useState } from 'react';
import { ScrollText, Trash2 } from 'lucide-react';
import { useTranslations } from 'use-intl';
import { useClearLogs } from '@/api/log';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';

// SettingLog 提供进程内完成日志的清空操作。
export function SettingLog() {
    const t = useTranslations('setting');
    const clearLogs = useClearLogs();
    // 清空会删掉已落盘的全部历史与链路文件, 第一次点击只进入确认态, 3 秒内再点才执行。
    const [confirming, setConfirming] = useState(false);
    useEffect(() => {
        if (!confirming) return;
        const timer = window.setTimeout(() => setConfirming(false), 3000);
        return () => window.clearTimeout(timer);
    }, [confirming]);

    const handleClearLogs = () => {
        if (!confirming) {
            setConfirming(true);
            return;
        }
        setConfirming(false);
        clearLogs.mutate(undefined, {
            onSuccess: () => toast.success(t('log.clearSuccess')),
            onError: () => toast.error(t('log.clearFailed')),
        });
    };

    return (
        <div className="space-y-5 rounded-3xl border border-border bg-card p-6">
            <h2 className="flex items-center gap-2 text-lg font-bold text-card-foreground">
                <ScrollText className="size-5" />
                {t('log.title')}
            </h2>
            <div className="flex items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                    <Trash2 className="size-5 text-muted-foreground" />
                    <span className="text-sm font-medium">{t('log.clear.label')}</span>
                </div>
                <Button
                    variant="destructive"
                    size="sm"
                    onClick={handleClearLogs}
                    disabled={clearLogs.isPending}
                    className="rounded-xl"
                >
                    {clearLogs.isPending ? t('log.clear.clearing') : confirming ? t('log.clear.confirm') : t('log.clear.button')}
                </Button>
            </div>
        </div>
    );
}
