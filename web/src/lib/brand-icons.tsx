import type { ComponentType } from 'react';
import type { SvgIconProps } from '@thesvg/react';
import OpenAI from '@thesvg/react/openai';
import Claude from '@thesvg/react/claude';
import Anthropic from '@thesvg/react/anthropic';
import Gemini from '@thesvg/react/gemini';
import Antigravity from '@thesvg/react/antigravity-google';
import DeepSeek from '@thesvg/react/deepseek';
import Qwen from '@thesvg/react/qwen';
import Kimi from '@thesvg/react/kimi';
import Moonshot from '@thesvg/react/moonshot-ai';
import Zhipu from '@thesvg/react/zhipu';
import Grok from '@thesvg/react/grok-xai';
import Doubao from '@thesvg/react/doubao';
import Hunyuan from '@thesvg/react/hunyuan';
import Minimax from '@thesvg/react/minimax';
import Mistral from '@thesvg/react/mistral';
import XiaomiMimo from '@thesvg/react/xiaomi-mimo';
import Wenxin from '@thesvg/react/wenxin';
import Stepfun from '@thesvg/react/stepfun';
import Meta from '@thesvg/react/meta';
import Nvidia from '@thesvg/react/nvidia';
import AlibabaCloud from '@thesvg/react/alibaba-cloud';
import Bailian from '@thesvg/react/bailian';
import Tencent from '@thesvg/react/tencent';
import TencentCloud from '@thesvg/react/tencentcloud';
import Volcengine from '@thesvg/react/volcengine';
import SiliconFlow from '@thesvg/react/siliconcloud-siliconflow';
import OpenRouter from '@thesvg/react/openrouter';
import Groq from '@thesvg/react/groq';
import ModelScope from '@thesvg/react/modelscope';
import Azure from '@thesvg/react/azure';
import Aws from '@thesvg/react/aws';
import Cloudflare from '@thesvg/react/cloudflare';
import Ollama from '@thesvg/react/ollama';
import NewAPI from '@thesvg/react/new-api';
import Kiro from '@thesvg/react/kiro';
import Codex from '@thesvg/react/codex';
import Cursor from '@thesvg/react/cursor';
import GithubCopilot from '@thesvg/react/github-copilot';

// BrandIcon 是可供渠道选用的厂商或模型图标。
// id 会落库 (channels.icon), 已发布的 id 不能改名, 否则已选的渠道会丢图标; 新增图标只往表里追加。
export type BrandIcon = {
    id: string;
    label: string;
    Icon: ComponentType<SvgIconProps>;
    className?: string; // 底色为白色或纯黑的图标需按主题反色, 否则在对应主题下看不见。
};

// 有 color 变体的图标用彩色版: 它们的默认变体是跟随文字颜色的单色。
// 默认变体以浅色或白色描边的图标改用 mono, 否则在浅色卡片上看不见。
// 各组件的 variant 联合类型互不相同, 包一层再放进表里, 表的元素类型才能统一。
const withVariant = <V extends string>(Icon: ComponentType<SvgIconProps & { variant?: V }>, variant: V) =>
    function VariantIcon(props: SvgIconProps) {
        return <Icon variant={variant} {...props} />;
    };
const colored = (Icon: ComponentType<SvgIconProps & { variant?: 'color' }>) => withVariant(Icon, 'color');
const mono = (Icon: ComponentType<SvgIconProps & { variant?: 'mono' }>) => withVariant(Icon, 'mono');

const INVERT = 'brightness-0 dark:invert';

export const BRAND_ICONS: BrandIcon[] = [
    // 模型厂商
    { id: 'openai', label: 'OpenAI', Icon: OpenAI, className: INVERT },
    { id: 'claude', label: 'Claude', Icon: Claude },
    { id: 'anthropic', label: 'Anthropic', Icon: Anthropic, className: INVERT },
    { id: 'gemini', label: 'Gemini', Icon: Gemini },
    { id: 'antigravity', label: 'Antigravity', Icon: colored(Antigravity) },
    { id: 'deepseek', label: 'DeepSeek', Icon: DeepSeek },
    { id: 'qwen', label: '通义千问', Icon: Qwen, className: INVERT },
    { id: 'kimi', label: 'Kimi', Icon: Kimi },
    { id: 'moonshot', label: 'Moonshot', Icon: Moonshot },
    { id: 'zhipu', label: '智谱 GLM', Icon: colored(Zhipu) },
    { id: 'grok', label: 'Grok', Icon: Grok },
    { id: 'doubao', label: '豆包', Icon: colored(Doubao) },
    { id: 'hunyuan', label: '腾讯混元', Icon: colored(Hunyuan) },
    { id: 'minimax', label: 'MiniMax', Icon: Minimax },
    { id: 'mistral', label: 'Mistral', Icon: colored(Mistral) },
    { id: 'xiaomi-mimo', label: '小米 MiMo', Icon: XiaomiMimo },
    { id: 'wenxin', label: '文心', Icon: colored(Wenxin) },
    { id: 'stepfun', label: '阶跃星辰', Icon: colored(Stepfun) },
    { id: 'meta', label: 'Meta', Icon: Meta },
    { id: 'nvidia', label: 'NVIDIA', Icon: Nvidia },
    // 云平台与中转服务
    { id: 'alibaba-cloud', label: '阿里云', Icon: AlibabaCloud },
    { id: 'bailian', label: '阿里百炼', Icon: colored(Bailian) },
    { id: 'tencent', label: '腾讯', Icon: colored(Tencent) },
    { id: 'tencent-cloud', label: '腾讯云', Icon: colored(TencentCloud) },
    { id: 'volcengine', label: '火山引擎', Icon: colored(Volcengine) },
    { id: 'siliconflow', label: '硅基流动', Icon: colored(SiliconFlow) },
    { id: 'openrouter', label: 'OpenRouter', Icon: OpenRouter, className: INVERT },
    { id: 'groq', label: 'Groq', Icon: Groq },
    { id: 'modelscope', label: '魔搭', Icon: ModelScope },
    { id: 'azure', label: 'Azure', Icon: Azure },
    { id: 'aws', label: 'AWS', Icon: colored(Aws) },
    { id: 'cloudflare', label: 'Cloudflare', Icon: Cloudflare },
    { id: 'ollama', label: 'Ollama', Icon: mono(Ollama) },
    { id: 'new-api', label: 'New API', Icon: colored(NewAPI) },
    // 编程工具
    { id: 'kiro', label: 'Kiro', Icon: Kiro },
    { id: 'codex', label: 'Codex', Icon: Codex, className: 'dark:invert' },
    { id: 'cursor', label: 'Cursor', Icon: Cursor },
    { id: 'github-copilot', label: 'GitHub Copilot', Icon: mono(GithubCopilot) },
];

const BRAND_ICON_MAP = new Map(BRAND_ICONS.map((icon) => [icon.id, icon]));

// getBrandIcon 按落库的 id 取图标; 空串或已不在表里的 id 返回 undefined, 由调用方显示占位。
export function getBrandIcon(id: string): BrandIcon | undefined {
    return BRAND_ICON_MAP.get(id);
}
