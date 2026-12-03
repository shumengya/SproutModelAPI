import { useState, type Dispatch, type SetStateAction } from 'react';
import { toast } from 'sonner';
import { useTranslations } from 'use-intl';
import { useFetchModel, type FetchModel } from '@/api/channel';
import { ALL_PROTOCOLS, type ProtocolDetection } from './detect';
import { grantKey, toChannelConfig, type ChannelFormState } from './state';

// PickerState 是一次拉取的结果, 等用户在弹窗里挑选要加入的模型。
export type PickerState = { keyName: string; fetched: FetchModel[] };

// useModelProbe 按凭据拉取上游模型列表, 结果先交给选择弹窗, 由用户决定加入哪些、是否检测协议。
// 不再拉到即全部加入并检测: 聚合类渠道动辄几百个模型, 全部加入会让列表与检测请求一起卡死, 也会耗光套餐额度。
export function useModelProbe(detection: ProtocolDetection) {
    const t = useTranslations('channel.form');
    const fetchModel = useFetchModel();
    const [pendingKey, setPendingKey] = useState<string | null>(null); // 正在拉取的凭据名称, 只转动该行的图标。
    const [picker, setPicker] = useState<PickerState | null>(null);

    // probe 拉取指定凭据可用的模型并打开选择弹窗。
    const probe = async (state: ChannelFormState, keyName: string) => {
        // 模型页的拉取按钮不按凭据禁用, 选中的凭据可能还没填 Key, 在此挡掉空请求。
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
            setPicker({ keyName, fetched });
        } catch (error) {
            toast.error(t('modelRefreshFailed'), { description: String(error) });
        } finally {
            setPendingKey(null);
        }
    };

    // confirm 把选中的模型加入表单。勾选自动检测时授权全部交给实测;
    // 不检测时先用拉取接口给出的协议作为初始授权 (只说明模型列表接口能通), 之后可随时在模型页重测。
    const confirm = (
        state: ChannelFormState,
        setState: Dispatch<SetStateAction<ChannelFormState>>,
        selected: string[],
        autoDetect: boolean,
    ) => {
        if (!picker) return;
        const added = selected.filter((name) => !state.models.includes(name));
        const grants = new Map(state.grants);
        if (!autoDetect) {
            const protocolsByName = new Map(picker.fetched.map((m) => [m.name, m.protocols]));
            for (const name of added) {
                const protocols = protocolsByName.get(name) ?? 0;
                if (protocols) grants.set(grantKey(name, picker.keyName), protocols);
            }
        }
        const next = { ...state, models: [...state.models, ...added], grants };
        setState(next);
        setPicker(null);
        if (added.length > 0) {
            toast.success(t('modelPickerAdded', { count: added.length }));
            if (autoDetect) {
                void detection.detect(next, { models: added, keyNames: [picker.keyName], protocols: ALL_PROTOCOLS });
            }
        }
    };

    return { probe, pendingKey, picker, confirm, cancel: () => setPicker(null) };
}

export type ModelProbe = ReturnType<typeof useModelProbe>;
