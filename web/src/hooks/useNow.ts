import { useEffect, useState } from 'react';

// useNow 返回每隔 intervalMs 刷新一次的当前时间 (毫秒), 供 "3 分钟前" 一类的相对时间随时间推移更新。
export function useNow(intervalMs: number) {
    const [now, setNow] = useState(() => Date.now());

    useEffect(() => {
        const timer = window.setInterval(() => setNow(Date.now()), intervalMs);
        return () => window.clearInterval(timer);
    }, [intervalMs]);

    return now;
}
