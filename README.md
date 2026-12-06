<div align="center">

<img src="web/public/logo.svg" alt="SproutModelAPI" width="96" height="96">

# SproutModelAPI

A personal LLM API relay gateway: channel → group → model ID, OpenAI / Anthropic / Gemini protocol conversion, single-binary deployment.

English | [简体中文](README_zh.md)

</div>

A modified fork of [bestruirui/octopus](https://github.com/bestruirui/octopus). Main changes: relay-style groups, the Gemini protocol, real protocol testing, model name mapping, and persistent request trace logs.

## Features

- **Relay-style groups**: a group holds channels (or only some of a channel's models), API keys are bound to a group, and clients request real model IDs
- **Four protocols**: OpenAI Chat / OpenAI Responses / Anthropic Messages / Gemini; same-protocol requests pass through as-is, cross-protocol requests are converted
- **Real protocol tests**: when a model is added, each protocol gets one real request, and only passing protocols are granted
- **Model name mapping**: rename a channel's messy model IDs to standard ones, or add aliases (for example `claude-sota` pointing to the latest Claude); spelling variants such as `claude-sonnet-5.5` / `claude-sonnet-5-5` are tolerated
- **Failover**: within a group, channels are tried in order, with cooldown, recovery probes and post-failover affinity
- **Trace logs**: the client request, every upstream round trip and the returned response are kept for each request and survive restarts
- **Pricing and stats**: official prices are synced from [models.dev](https://models.dev); tokens and cost are tracked per channel, model, key and day
- **Single binary**: the web UI is embedded; SQLite / MySQL / PostgreSQL are supported

## Quick Start

Requires Go 1.26+, Node.js 20.19+ and pnpm.

```bash
git clone https://github.com/shumengya/SproutModelAPI.git
cd SproutModelAPI
cd web && pnpm install && pnpm run build && cd ..   # the web UI is embedded, so build it first
go build -o sproutmodelapi .
./sproutmodelapi start
```

Open `http://localhost:8080` and sign in with `admin` / `admin`. **Change the password right away.**

There is no Docker image or release for this fork; the upstream image `bestrui/octopus` does not include these changes.

## Workflow

1. **Add a channel**: enter the base URL and key, click "Fetch models" to pick the models to add, and optionally test which protocols each model supports.
2. **Set up groups**: new channels join the `default` group automatically; you can also create groups that hold only certain channels or models (for example a DeepSeek-only group).
3. **Create API keys**: on the API Keys page in the sidebar, choose the group, and optionally restrict models and set cost quotas, concurrency, requests per minute and expiry.
4. **Connect clients**: see below.

When several channels in a group serve the requested model, they are used in the group's channel order: the first one serves traffic, and after repeated failures it cools down and the next one takes over. Retries, timeouts, cooldown and affinity are configurable per group.

## Client Integration

| Client protocol | Endpoint | Auth |
|---|---|---|
| OpenAI Chat | `POST /v1/chat/completions` | `Authorization: Bearer <key>` |
| OpenAI Responses | `POST /v1/responses` | same as above |
| Anthropic Messages | `POST /v1/messages` | `x-api-key: <key>` |
| Gemini | `POST /v1beta/models/{model}:generateContent`, streaming via `:streamGenerateContent` | `x-goog-api-key: <key>` or `?key=<key>` |
| Image generation / edit | `POST /v1/images/generations`, `POST /v1/images/edits`; routed only to channels granted Image, per-request prices billed per image | `Authorization: Bearer <key>` |
| Model list | `GET /v1/models`, `GET /v1beta/models` | per protocol |
| Key quota and usage | `GET /v1/usage`; still answers when a quota is used up, and does not count toward concurrency or RPM | any of the above |

The client protocol is independent of the channel protocol; the gateway converts between them. Base URLs for common clients:

```text
OpenAI SDK / Codex   http://<host>:8080/v1
Claude Code          ANTHROPIC_BASE_URL=http://<host>:8080
Gemini SDK           base_url=http://<host>:8080
```

## Configuration

The config file defaults to `data/config.json` and is created on first start:

```json
{
  "server": { "host": "0.0.0.0", "port": 8080 },
  "database": { "type": "sqlite", "path": "data/data.db" },
  "log": { "level": "info" }
}
```

- `server.host` accepts several comma-separated addresses, for example `"127.0.0.1,10.0.0.2"`, to listen only on loopback and a private network.
- `database.type` is `sqlite`, `mysql` (`user:pass@tcp(host:3306)/db`) or `postgres` (`postgresql://user:pass@host:5432/db`); create the database first for the latter two.
- Every option can be overridden by an environment variable: `OCTOPUS_` plus the config path, for example `OCTOPUS_SERVER_PORT=9000`. The prefix keeps the upstream name for compatibility with existing deployments.

**Data directory**: the database and logs live under `data/`. Request summaries are stored in the database for 30 days; traces are stored as `data/logs/<date>/<id>.json.gz` for 3 days, capped at 1 GB in total.

**Stop the service** with `Ctrl+C` or `SIGTERM`: stats are accumulated in memory and saved periodically, so `kill -9` loses the most recent stats.

## Acknowledgements

- [bestruirui/octopus](https://github.com/bestruirui/octopus): the base of this project
- [looplj/axonhub](https://github.com/looplj/axonhub): protocol conversion
- [models.dev](https://models.dev): model price data

## License

[AGPL-3.0](LICENSE). If you offer this as a service, you must make the modified source available to its users.
