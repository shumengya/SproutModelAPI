import { useState, type Dispatch, type SetStateAction } from 'react';
import { toast } from 'sonner';
import { useTranslations } from 'use-intl';
import { useFetchModel } from '@/api/channel';
import { ALL_PROTOCOLS, type ProtocolDetection } from './detect';
import { toChannelConfig, type ChannelFormState } from './state';

// useModelProbe 按凭据拉取上游模型列表, 供模型页与凭据页共用。
// 拉到的只有模型名: 模型列表接口能通不代表对话接口能通, 协议一律交给随后的实测检测决定。
export function useModelProbe(detection: ProtocolDetection) {
    const t = useTranslations('channel.form');
    const fetchModel = useFetchModel();
    const [pendingKey, setPendingKey] = useState<string | null>(null); // 正在拉取的凭据名称, 只转动该行的图标。

    // probe 拉取指定凭据可用的模型并入模型集合, 再对新出现的模型检测全部协议。
    // 已有模型不重测: 每格检测都是一次真实的上游请求, 套餐类渠道有请求次数额度; 需要重测时用表头的检测按钮。
    // 上游未返回但本地已有的模型保留: 静默删除会打断正在使用该模型的路由。
    const probe = async (
        state: ChannelFormState,
        setState: Dispatch<SetStateAction<ChannelFormState>>,
        keyName: string,
    ) => {
        // 模型页的刷新按钮不按凭据禁用, 选中的凭据可能还没填 Key, 在此挡掉空请求。
        const channelKey = state.keys.find((k) => k.name === keyName);
        if (!channelKey || channelKey.key.trim() === '') return;

        setPendingKey(keyName);
        try {
            const fetched = await fetchModel.mutateAsync({
                channel: toChannelConfig(state),
                key: channelKey.key.trim(),
            });
            if (fetched.length === 0) {
                toast.warning(t('modelRefreshEmpty'));
                return;
            }
            // 已被某个对外名称映射过去的上游模型不再重复加入, 否则改过名的模型每次刷新都会以原名冒出来。
            const mapped = new Set(Object.values(state.upstreams));
            const added = fetched.map(({ name }) => name).filter((name) => !state.models.includes(name) && !mapped.has(name));
            const next = { ...state, models: [...state.models, ...added] };
            setState(next);
            toast.success(t('modelRefreshSuccess', { count: fetched.length }));
            if (added.length > 0) {
                void detection.detect(next, { models: added, keyNames: [keyName], protocols: ALL_PROTOCOLS });
            }
        } catch (error) {
            toast.error(t('modelRefreshFailed'), { description: String(error) });
        } finally {
            setPendingKey(null);
        }
    };

    return { probe, pendingKey };
}
