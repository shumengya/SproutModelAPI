// 文档页里的示例代码与接口清单; 代码本身不随语言变化, 只替换网关地址与占位符。

export type Placeholders = { base: string; key: string; model: string; hello: string };

// gatewayBase 是本网关对外的地址: 前端与转发接口同源, 部署在子路径下时也一起带上。
export const gatewayBase = new URL('.', document.baseURI).href.replace(/\/$/, '');

export const ENDPOINTS: { method: 'GET' | 'POST'; paths: string[] }[] = [
    { method: 'POST', paths: ['/v1/chat/completions'] },
    { method: 'POST', paths: ['/v1/responses'] },
    { method: 'POST', paths: ['/v1/messages'] },
    { method: 'POST', paths: ['/v1beta/models/{model}:generateContent'] },
    { method: 'POST', paths: ['/v1/images/generations'] },
    { method: 'POST', paths: ['/v1/images/edits'] },
    { method: 'GET', paths: ['/v1/models', '/v1beta/models'] },
    { method: 'GET', paths: ['/v1/usage'] },
];

export const authForms = (key: string) => [`Authorization: Bearer <${key}>`, `x-api-key: <${key}>`, `x-goog-api-key: <${key}>`, `?key=<${key}>`];

export type Snippet = { id: 'claude' | 'codex' | 'openai' | 'gemini' | 'image' | 'curl'; label: string; blocks: { label: string; code: string }[] };

export function clientSnippets({ base, key, model, hello }: Placeholders): Snippet[] {
    return [
        {
            id: 'claude',
            label: 'Claude Code',
            blocks: [{
                label: 'settings.json',
                code: `{
  "env": {
    "ANTHROPIC_BASE_URL": "${base}",
    "ANTHROPIC_AUTH_TOKEN": "<${key}>"
  }
}`,
            }],
        },
        {
            id: 'codex',
            label: 'Codex CLI',
            blocks: [
                {
                    label: 'config.toml',
                    code: `model_provider = "sprout"
model = "<${model}>"

[model_providers.sprout]
name = "SproutModelAPI"
base_url = "${base}/v1"
env_key = "SPROUT_API_KEY"
wire_api = "responses"`,
                },
                { label: 'shell', code: `export SPROUT_API_KEY="<${key}>"` },
            ],
        },
        {
            id: 'openai',
            label: 'OpenAI SDK',
            blocks: [{
                label: 'Python',
                code: `from openai import OpenAI

client = OpenAI(base_url="${base}/v1", api_key="<${key}>")
resp = client.chat.completions.create(
    model="<${model}>",
    messages=[{"role": "user", "content": "${hello}"}],
)
print(resp.choices[0].message.content)`,
            }],
        },
        {
            id: 'gemini',
            label: 'Gemini SDK',
            blocks: [{
                label: 'Python',
                code: `from google import genai

client = genai.Client(api_key="<${key}>", http_options={"base_url": "${base}"})
resp = client.models.generate_content(model="<${model}>", contents="${hello}")
print(resp.text)`,
            }],
        },
        {
            id: 'image',
            label: 'Images',
            blocks: [{
                label: 'shell',
                code: `curl ${base}/v1/images/generations \\
  -H "Authorization: Bearer <${key}>" \\
  -H "content-type: application/json" \\
  -d '{"model": "<${model}>", "prompt": "${hello}", "n": 1, "size": "1024x1024"}'`,
            }],
        },
        {
            id: 'curl',
            label: 'curl',
            blocks: [{
                label: 'shell',
                code: `curl ${base}/v1/messages \\
  -H "x-api-key: <${key}>" \\
  -H "anthropic-version: 2023-06-01" \\
  -H "content-type: application/json" \\
  -d '{"model": "<${model}>", "max_tokens": 1024, "messages": [{"role": "user", "content": "${hello}"}]}'`,
            }],
        },
    ];
}

export const usageRequest = ({ base, key }: Placeholders) => `curl ${base}/v1/usage -H "Authorization: Bearer <${key}>"`;

// 示例响应: 各周期的重置时间按同一个首次请求时刻 (first_used_at) 推算, 与实际接口一致。
export const usageResponse = ({ model }: Placeholders) => `{
  "name": "my-key",
  "key": "sk-octo...a1b2",
  "expire_at": 0,
  "models": ["<${model}>"],
  "first_used_at": 1796380000,
  "last_used_at": 1796385000,
  "currency": "USD",
  "quota": {
    "five_hour": { "limit": 5, "used": 1.2, "remaining": 3.8, "percent": 24, "reset_at": 1796398000 },
    "daily": { "limit": 10, "used": 3.6, "remaining": 6.4, "percent": 36, "reset_at": 1796466400 },
    "weekly": { "limit": null, "used": 3.6, "remaining": null, "percent": null, "reset_at": 1796984800 },
    "monthly": { "limit": 100, "used": 3.6, "remaining": 96.4, "percent": 3.6, "reset_at": 1799058400 },
    "total": { "limit": null, "used": 12.5, "remaining": null, "percent": null, "reset_at": 0 }
  },
  "rate_limit": {
    "concurrency": { "limit": 4, "current": 1 },
    "rpm": { "limit": 60, "current": 3 }
  },
  "usage": {
    "today": { "requests": 42, "failed_requests": 1, "input_tokens": 120000, "output_tokens": 8000, "cost": 3.6 },
    "total": { "requests": 180, "failed_requests": 3, "input_tokens": 510000, "output_tokens": 36000, "cost": 12.5 }
  }
}`;
