# AGENTS.md

## 项目是什么

萌芽中转网关 SproutModelAPI：个人用的 LLM API 中转网关，魔改自 [bestruirui/octopus](https://github.com/bestruirui/octopus)（remote `upstream`）。
后端 Go（gin + gorm，协议转换用 `github.com/looplj/axonhub/llm`），前端 React 19 + Vite 8，构建产物输出到 `static/out` 并 embed 进二进制。

## 常用命令

| 目的 | 命令 |
|---|---|
| 前端依赖 | `pnpm --dir web install` |
| 前端构建（改了前端后，构建二进制前必须先跑） | `pnpm --dir web run build` |
| 前端类型检查 | `pnpm --dir web exec tsc --noEmit` |
| 前端 lint（按目录） | `pnpm --dir web exec eslint src/components/modules/<模块>` |
| 后端编译与检查 | `go build ./... && go vet ./internal/...` |
| 单元测试 | `go test ./internal/price/ ./internal/utils/modelname/` |
| 本地试跑（在临时目录里跑，免得在仓库里生成 `data/`） | `OCTOPUS_SERVER_PORT=18090 <二进制> start` |

- 全量 lint 有 6 条历史遗留报错（`group/ItemList.tsx` 的 refs、`log/Item.tsx` 的 setState in effect、`ui/chart.tsx` 的 only-export-components），不是新问题。判断是否新增时对比 HEAD：
  `git show HEAD:web/src/<文件> | pnpm --dir web exec eslint --stdin --stdin-filename src/<文件>`
- 本机部署用仓库外的私有脚本 `scripts/deploy.cmd`（已在 `.git/info/exclude`，不进仓库）。

## 核心模型（改路由、分组、价格前先看）

- **渠道**：凭据 × 模型 = 授权（`channel_grants`），每条授权带协议位掩码。协议位 `1<<1` Chat、`1<<2` Responses、`1<<3` Anthropic、`1<<4` Gemini、`1<<5` Image（OpenAI 图片接口），已落库，**不可改值**。
- **授权协议由实测写入**（`/api/v1/channel/test-protocol` 发一次 32 Token 的真实请求）。不要回退到"按 `/models` 推断"或默认勾 Responses：勾错会把请求透传到上游不存在的端点。
- **分组**：分组 → 渠道（`group_items.models` 为空表示整渠道，否则只放列出的对外模型）。API Key 绑一个分组，`group_id = 0` 表示 `default`。`default` 不能删除或改名；新建渠道会自动追加进 `default`。
- **选路**：`op.GroupRouteCandidates` 按渠道优先级、同渠道内按凭据名排出候选，`relay/route.go` 按 (分组, 模型) 记冷却、探测与亲和。
- **透传与转换**：客户端协议在授权协议里就透传，否则按 Anthropic > Responses > Chat > Gemini 选一个转换。
- **图片接口**：`/v1/images/generations`、`/v1/images/edits` 只走带 Image 位的授权并原样透传（`relay/image.go`），不与对话协议互转；只有 Image 位的授权也不参与对话选路。测 Image 会真实生成一张图，所以自动检测不跑它，只在授权表里点那一格时单独测。按次价格按生成的张数计。
- **模型名**：`channel_models.name` 是对外名称，`upstream` 是上游名（空表示相同）。选路、`/v1/models`、Key 白名单、价格一律按对外名；发往上游一律用 `UpstreamName()`。跨协议时在 `conversionMiddleware.OnInboundLlmRequest` 里换名，因为各入站转换器取模型的位置不同（Gemini 在 URL 路径上）。
- **名字容错**：`internal/utils/modelname.Canonical` 让价格匹配和路由共用同一套规整规则：两侧都是 1~2 位数字时 `. - _` 等价，大小写不计，日期与 `235b` 这类保持原样。路由只认**唯一**近似命中，多个命中直接报错，不替客户端猜。

## 踩过的坑

### 迁移
- 老迁移（`internal/db/migrate/0xx.go`）若引用 `model.*` 结构体，改模型字段就会让老迁移编译失败或改变行为。迁移里用局部冻结结构体（参考 `011.go` 的 `groupItemV11`）。
- after-auto-migration 在**全新库**也会执行。必须先判断要迁移的旧列是否存在再处理（`007.go` 曾在新库报 `groups.mode not found`）。
- 新增列读出 `NULL` 时，读取侧要兜成空数组（`group_items.models`），前端约定集合字段恒为数组。

### Gemini
- 模型名和流式标志在 URL 路径 `{model}:generateContent` 上，请求体里没有。**不要往请求体注入 `model` 字段**，Gemini 会以未知字段拒绝。
- 客户端可能用 `?key=` 传本网关的 Key，转发前要删掉 `key` 和 `alt` 查询参数，否则会把客户端凭据透传给上游。
- axonhub 的 gemini 出站 `EndpointPath` 会整体替换路径，导致丢掉模型名，所以渠道的 `gemini_path` 要经 `APIVersion` 传入；BaseURL 的尾斜杠要先裁掉。

### 价格
- 价格表的键是小写对外模型名。models.dev 只采用研发商自己的条目；腾讯混元没有研发商条目，挂在 `tencent-tokenhub` 下（`developerFamilies` 里按 `hy` 前缀收录）。
- 价格库只在内存，价格页条目建好后不会跟着官方调价。定时任务只回填**全 0** 的条目，不要覆盖非 0 条目，它们可能是手改的。

### 转发与日志
- 上游返回 200 后只发启动事件、迟迟不出字时，事件会被暂存到首个输出为止；超时原因由 `describeStall` 按进展写明，不要退回一句 timeout。
- 持有 `relay` 的全局 `mu` 时不能做文件或 DB I/O（读落盘链路、写日志），否则会卡住全部请求的状态写入。
- 日志：内存里保留最近 50 条，同时异步落盘：摘要进 `request_logs`（30 天），链路存 `data/logs/<日期>/<ID>.json.gz`（3 天，总量 1GB）。进程内 ID 启动时接续表里的最大 ID，否则重启后新日志会覆盖旧文件。
- 改管理员密码会让当前 JWT 立即失效，同一会话里接着改用户名要先重新登录。

### 前端与构建
- 三份语言文件 `web/src/locales/{zh_hans,zh_hant,en}.json` 要同步改；用脚本改时按 `indent=4`、`ensure_ascii=False` 写回，保持原格式。
- `vite build` 的 `emptyOutDir` 每次都会删掉 `static/out/README.md`，所以 `git status` 总有这条删除，**不要提交它**（它是 embed 需要的占位文件）。
- 版本号要前后端一致：后端用 ldflags 注入 `internal/conf.Version`，前端用 `VITE_APP_VERSION`。两边不一致时，设置页会提示"缓存不一致"。

### Windows 环境
- `.cmd` 用 GBK + CRLF 保存（本机代码页 936），UTF-8 的中文注释会被 cmd 当成命令执行。`for /f` 的命令串里 `=` 是分隔符，带 `=` 的参数要加引号。
- 在 Git Bash 的 heredoc 里给 Python 写 Windows 路径，反斜杠容易被转义坏；较长的编辑脚本先写进临时文件再执行。

## 边界

- 公开仓库：提交内容和提交说明里**不写**服务器别名、内网或公网 IP、域名、Key、密码。部署细节只放本地。
- 不提交 `scripts/deploy.cmd`、`data/`、`static/out/*`（README 占位除外）。
- 保持不变（为兼容已有部署）：Go 模块路径 `github.com/bestruirui/octopus`、环境变量前缀 `OCTOPUS_`、新 Key 前缀 `sk-octopus-`。
- 在线更新已关闭（它会用原项目的 Release 覆盖魔改版），不要恢复 `/api/v1/update` 的拉取与执行接口。
- `scripts/build.sh`、`scripts/dockerfile/`、`.github/workflows/` 是原项目的发布链路，本仓库的 Actions 已关闭，改了也不会运行。

## 完成标准

- 后端改动：`go build ./... && go vet ./internal/...`，有单元测试的包跑 `go test`。
- 前端改动：`tsc --noEmit` 和 `vite build` 通过，lint 不新增报错。
- 改路由、协议、迁移：起一个临时实例，用 Python 写的假上游（模拟 OpenAI 与 Gemini）端到端验证，并覆盖全新库和旧库升级两种情况。
- 一个提交只做一件事，格式为 `<type>(<scope>): <中文 subject>`。
