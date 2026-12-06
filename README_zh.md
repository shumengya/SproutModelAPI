<div align="center">

<img src="web/public/logo.svg" alt="SproutModelAPI" width="96" height="96">

# 萌芽中转网关 SproutModelAPI

面向个人的 LLM API 中转网关：渠道 → 分组 → 模型 ID，OpenAI / Anthropic / Gemini 协议互转，单文件部署。

简体中文 | [English](README.md)

</div>

基于 [bestruirui/octopus](https://github.com/bestruirui/octopus) 魔改，主要改动：中转站式分组、Gemini 协议、协议实测检测、模型名映射、请求链路日志持久化。

## 特性

- **中转站分组**：分组里放渠道（也可只放渠道的部分模型），API Key 绑定分组，客户端直接用真实模型 ID 请求
- **四协议互转**：OpenAI Chat / OpenAI Responses / Anthropic Messages / Gemini，同协议原样透传，跨协议自动转换
- **协议实测**：添加模型时对每种协议发一次真实请求，通过才授权
- **模型名映射**：把渠道里不规范的模型名改成标准 ID，或加别名（如 `claude-sota` 指向最新的 Claude）；`claude-sonnet-5.5` / `claude-sonnet-5-5` 这类写法差异自动容错
- **故障转移**：同一分组内按渠道顺序切换，失败冷却、恢复探测、切换后亲和
- **链路日志**：每个请求的客户端请求、各轮上游往返与返回内容都可查看，重启不丢
- **价格统计**：自动同步 [models.dev](https://models.dev) 官方价格，按渠道、模型、Key、天统计 Token 与费用
- **单文件部署**：前端嵌入二进制，支持 SQLite / MySQL / PostgreSQL

## 快速开始

需要 Go 1.26+、Node.js 20.19+ 与 pnpm。

```bash
git clone https://github.com/shumengya/SproutModelAPI.git
cd SproutModelAPI
cd web && pnpm install && pnpm run build && cd ..   # 前端会嵌入二进制，须先构建
go build -o sproutmodelapi .
./sproutmodelapi start
```

打开 `http://localhost:8080`，默认账号 `admin` / `admin`，**登录后立即修改**。

本项目不提供 Docker 镜像与 Release；原项目的镜像 `bestrui/octopus` 不含这里的改动。

## 使用流程

1. **添加渠道**：填地址与 Key，点"拉取模型"挑选要加入的模型，可顺带检测每个模型支持的协议。
2. **配置分组**：新渠道会自动进入 `default` 分组；也可以新建分组，只放某些渠道或某些模型（比如只含 DeepSeek 的分组）。
3. **创建 API Key**：在侧边栏的"密钥"页新建，选择所属分组，可再限定模型、费用额度、并发、每分钟请求与有效期。
4. **接入客户端**：见下文。

同一分组里多个渠道都有请求的模型时，按分组内的渠道顺序故障转移：排前面的先用，连续失败后冷却并切到下一个。重试次数、超时、冷却与亲和时间可在分组的"路由策略"里调整。

## 客户端接入

| 客户端协议 | 地址 | 认证 |
|---|---|---|
| OpenAI Chat | `POST /v1/chat/completions` | `Authorization: Bearer <key>` |
| OpenAI Responses | `POST /v1/responses` | 同上 |
| Anthropic Messages | `POST /v1/messages` | `x-api-key: <key>` |
| Gemini | `POST /v1beta/models/{model}:generateContent`，流式为 `:streamGenerateContent` | `x-goog-api-key: <key>` 或 `?key=<key>` |
| 图片生成 / 编辑 | `POST /v1/images/generations`、`POST /v1/images/edits`，只走授权了 Image 的渠道，按次价格按张数计 | `Authorization: Bearer <key>` |
| 模型列表 | `GET /v1/models`、`GET /v1beta/models` | 同对应协议 |
| 密钥额度与用量 | `GET /v1/usage`，额度用尽时仍可查询，不占并发与 RPM | 以上任一方式 |

客户端用哪种协议与渠道用哪种协议无关，网关会自动转换。常见客户端的 Base URL：

```text
OpenAI SDK / Codex   http://<host>:8080/v1
Claude Code          ANTHROPIC_BASE_URL=http://<host>:8080
Gemini SDK           base_url=http://<host>:8080
```

## 配置

配置文件默认为 `data/config.json`，首次启动自动生成：

```json
{
  "server": { "host": "0.0.0.0", "port": 8080 },
  "database": { "type": "sqlite", "path": "data/data.db" },
  "log": { "level": "info" }
}
```

- `server.host` 可用逗号写多个地址，例如 `"127.0.0.1,10.0.0.2"`，只在本机与内网监听。
- `database.type` 支持 `sqlite`、`mysql`（`user:pass@tcp(host:3306)/db`）、`postgres`（`postgresql://user:pass@host:5432/db`）；后两种需先建好库。
- 配置项都可用环境变量覆盖：`OCTOPUS_` + 配置路径，例如 `OCTOPUS_SERVER_PORT=9000`。前缀沿用原项目名，以兼容已有部署。

**数据目录**：数据库与日志都在 `data/` 下。请求摘要存数据库，保留 30 天；链路详情存为 `data/logs/<日期>/<ID>.json.gz`，保留 3 天，总量上限 1GB。

**停止服务**请用 `Ctrl+C` 或 `SIGTERM`：统计数据先在内存中累计、定期写库，强杀（`kill -9`）会丢失最近一段统计。

## 致谢

- [bestruirui/octopus](https://github.com/bestruirui/octopus)：本项目的基础
- [looplj/axonhub](https://github.com/looplj/axonhub)：协议转换实现
- [models.dev](https://models.dev)：模型价格数据

## 许可证

[AGPL-3.0](LICENSE)。对外提供服务时，须向使用者提供修改后的源码。
