import { useCallback, useState, type Dispatch, type SetStateAction } from 'react';
import { Protocol, PROTOCOL_LABELS, testChannelProtocol, type ProtocolTestResult } from '@/api/channel';
import { grantKey, toChannelConfig, upstreamOf, type ChannelFormState } from './state';

// ALL_PROTOCOLS 是自动检测覆盖的协议位。图片接口不在其列: 测它要真实生成一张图并产生费用,
// 只在用户点击 Image 那一格时单独测; 自动检测只改所测协议的位, 已有的 Image 授权不受影响。
export const ALL_PROTOCOLS = PROTOCOL_LABELS.map(({ bit }) => bit).filter((bit) => bit !== Protocol.OpenAIImage);

// DETECT_CONCURRENCY 是同时在途的测试请求数：太高会撞上游限流，把能通的协议误判为不通。
const DETECT_CONCURRENCY = 4;

// CellState 是授权表一格（模型 × 凭据 × 协议）在本次打开表单期间的检测状态；没测过的格子不在表里。
export type CellState = { status: 'pending' } | { status: 'done'; result: ProtocolTestResult };

// cellKey 生成检测状态的键，与授权键同用 \0 分隔。
export function cellKey(modelName: string, keyName: string, bit: number) {
    return `${grantKey(modelName, keyName)}\0${bit}`;
}

// isConclusive 判断一次测试能否作为协议支持与否的结论：成功、2xx 却解析不了、或除 408/429 外的 4xx。
// 4xx 包括 404 端点不存在、400 请求格式不认、401/403 该端点不认这份凭据，都说明这条授权走不通这个协议。
export function isConclusive(result: ProtocolTestResult) {
    if (result.ok) return true;
    const code = result.status_code;
    if (code >= 200 && code < 300) return true;
    return code >= 400 && code < 500 && code !== 408 && code !== 429;
}

// DetectTarget 是一次检测的范围：若干 (模型, 凭据) 组合在若干协议上的笛卡尔积。
export type DetectTarget = { models: string[]; keyNames: string[]; protocols: number[] };

// useProtocolDetection 调度协议检测并把结果写回授权：通过则置位，不通则清位，授权的协议完全由实测决定。
// 写回用函数式 setState：几十个请求并发返回，基于渲染时快照的写法会互相覆盖。
export function useProtocolDetection(setState: Dispatch<SetStateAction<ChannelFormState>>) {
    const [cells, setCells] = useState<Map<string, CellState>>(new Map());

    // detect 按调用时的表单快照取配置与凭据明文：检测的地址必须与保存后转发的地址一致。
    const detect = useCallback(async (snapshot: ChannelFormState, { models, keyNames, protocols }: DetectTarget) => {
        const config = toChannelConfig(snapshot);
        // model 是对外名称, 结果按它写回授权; upstream 是实际发给上游测试的模型名。
        const jobs: { model: string; upstream: string; keyName: string; key: string; bit: number }[] = [];
        for (const keyName of keyNames) {
            // 未填明文的凭据无从测试，也不会被保存。
            const key = snapshot.keys.find((k) => k.name === keyName)?.key.trim();
            if (!key) continue;
            for (const model of models) {
                for (const bit of protocols) jobs.push({ model, upstream: upstreamOf(snapshot, model), keyName, key, bit });
            }
        }
        if (jobs.length === 0) return;

        setCells((prev) => {
            const next = new Map(prev);
            for (const job of jobs) next.set(cellKey(job.model, job.keyName, job.bit), { status: 'pending' });
            return next;
        });

        let cursor = 0;
        const worker = async () => {
            while (cursor < jobs.length) {
                const job = jobs[cursor++];
                let result: ProtocolTestResult;
                try {
                    result = await testChannelProtocol({ channel: config, key: job.key, model: job.upstream, protocol: job.bit });
                } catch (error) {
                    result = { ok: false, latency_ms: 0, status_code: 0, error: String(error) };
                }
                setCells((prev) => new Map(prev).set(cellKey(job.model, job.keyName, job.bit), { status: 'done', result }));
                // 限流、超时、5xx 与网络错误说明不了协议支不支持，保持原勾选不动，免得把能通的协议误清掉。
                if (!isConclusive(result)) continue;
                setState((prev) => {
                    // 检测期间模型或凭据可能已被删掉，结果不再适用。
                    if (!prev.models.includes(job.model) || !prev.keys.some((k) => k.name === job.keyName)) return prev;
                    const mapKey = grantKey(job.model, job.keyName);
                    const current = prev.grants.get(mapKey) ?? 0;
                    const protocols = result.ok ? current | job.bit : current & ~job.bit;
                    if (protocols === current) return prev;
                    const grants = new Map(prev.grants);
                    if (protocols === 0) grants.delete(mapKey);
                    else grants.set(mapKey, protocols);
                    return { ...prev, grants };
                });
            }
        };
        await Promise.all(Array.from({ length: Math.min(DETECT_CONCURRENCY, jobs.length) }, worker));
    }, [setState]);

    let pending = 0;
    for (const cell of cells.values()) if (cell.status === 'pending') pending++;

    return { cells, detect, pending };
}

export type ProtocolDetection = ReturnType<typeof useProtocolDetection>;
