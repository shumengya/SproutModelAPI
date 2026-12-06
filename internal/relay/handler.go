package relay

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"path"
	"slices"
	"strings"
	"time"

	"github.com/bestruirui/octopus/internal/model"
	"github.com/bestruirui/octopus/internal/op"
	"github.com/bestruirui/octopus/internal/promptguard"
	"github.com/gin-contrib/sse"
	"github.com/gin-gonic/gin"
	"github.com/looplj/axonhub/llm"
	"github.com/looplj/axonhub/llm/httpclient"
	"github.com/looplj/axonhub/llm/transformer"
	"github.com/looplj/axonhub/llm/transformer/anthropic"
	"github.com/looplj/axonhub/llm/transformer/gemini"
	"github.com/looplj/axonhub/llm/transformer/openai"
	"github.com/looplj/axonhub/llm/transformer/openai/responses"
	"github.com/tidwall/sjson"
)

// Forward 按客户端协议承载一个请求的完整转发过程: 解析请求, 定位分组, 循环选目标请求上游, 直至提交响应或请求结束。
func Forward(format llm.APIFormat) gin.HandlerFunc {
	// 客户端协议同时定出入站转换器和请求协议位: 后者随请求状态推给界面, 也是每轮选择上游协议的首选。
	var inbound transformer.Inbound
	requestProtocol := model.ProtocolOpenAIChatCompletion
	switch format {
	case llm.APIFormatOpenAIResponse:
		inbound = responses.NewInboundTransformer()
		requestProtocol = model.ProtocolOpenAIResponse
	case llm.APIFormatAnthropicMessage:
		inbound = anthropic.NewInboundTransformer()
		requestProtocol = model.ProtocolAnthropicMessage
	case llm.APIFormatGeminiContents:
		inbound = gemini.NewInboundTransformer()
		requestProtocol = model.ProtocolGeminiContents
	default:
		inbound = openai.NewInboundTransformer()
	}

	return func(c *gin.Context) {
		// 完整读取客户端请求, 正文先登记到请求状态, 后续每轮直接改写为当前目标请求。
		raw, err := httpclient.ReadHTTPRequest(c.Request)
		if err != nil {
			rejectRequest(c, inbound, err)
			return
		}

		// 此处只读取选路和分流所需字段; 完整协议校验由同协议上游或跨协议 pipeline 完成。
		var metadata struct {
			Model     string `json:"model"`  // 客户端请求的模型名称。
			Streaming bool   `json:"stream"` // 客户端是否请求流式响应。
		}
		if format == llm.APIFormatGeminiContents {
			// Gemini 的模型与流式标志在路径末段 {model}:{action} 上, 请求体里没有; 按最后一个冒号切分, 模型名自身可能带冒号。
			suffix := path.Base(raw.Path)
			separator := strings.LastIndex(suffix, ":")
			modelName, action := "", ""
			if separator > 0 {
				modelName, action = suffix[:separator], suffix[separator+1:]
			}
			if modelName == "" || (action != "generateContent" && action != "streamGenerateContent") {
				rejectRequest(c, inbound, errors.New("unsupported gemini endpoint: "+raw.Path))
				return
			}
			metadata.Model = modelName
			metadata.Streaming = action == "streamGenerateContent"
			// key 是客户端访问本服务的凭据, 不能随查询参数透传给上游; alt 由出站转换器按流式与否自行拼接。
			raw.Query.Del("key")
			raw.Query.Del("alt")
		} else if err := json.Unmarshal(raw.Body, &metadata); err != nil {
			rejectRequest(c, inbound, err)
			return
		}

		group, resolved, requestedModel, err := resolveModel(c, metadata.Model, model.ProtocolsLLM)
		if err != nil {
			rejectRequest(c, inbound, err)
			return
		}
		metadata.Model = resolved
		groupID := group.ID

		// 提示词拦截: 命中拦截规则整条拒绝, 命中替换规则改写请求体后照常转发。
		// 判断先于登记请求, 落盘与推给界面的请求体因此是替换后的正文, 与实际发给上游的一致。
		guardedBody, guardHit := promptguard.Apply(raw.Body, op.PromptGuardRules())
		blocked := guardHit != nil && guardHit.Action == model.PromptRuleBlock
		if !blocked {
			raw.Body = guardedBody
		}

		// 登记进程内请求状态, 返回的记录是后续全部状态写入和前端可视化推送的入口。
		// 入站转换器统一解析各协议的思考等级; 解析失败仍由原有转发流程处理请求。
		reasoningEffort := ""
		if parsed, parseErr := inbound.TransformRequest(c.Request.Context(), raw); parseErr == nil {
			reasoningEffort = parsed.ReasoningEffort
		}
		request := newRequestState(c.Request.Context(), metadata.Model, requestedModel, reasoningEffort, group.ID, requestProtocol, string(raw.Body), c.GetInt("api_key_id"))
		request.trace.setClientRequest(raw)
		ctx := request.requestCtx

		// 命中拦截规则的请求仍登记为一条失败记录, 管理页据此能看到是谁在试探, 随后按客户端协议返回原因。
		if blocked {
			rejectErr := guardHit.Error()
			request.markFailed(rejectErr, "", nil)
			rejectRequest(c, inbound, rejectErr)
			return
		}
		failedGrantID := 0 // 当前累计连续失败次数的授权 ID。
		failures := 0      // 该授权包含首次请求的连续失败次数。

		for {
			if ctx.Err() != nil {
				request.markCanceled(ctx.Err(), "", nil)
				return
			}

			// 分组配置与渠道随时可改, 故每轮重新读取; 分组被删除时等待它重新出现。
			group, err = op.GroupGet(groupID)
			if err != nil {
				if !request.wait(ctx, model.DefaultGroupRelayConfig().MemberRetryIntervalSeconds) {
					return
				}
				continue
			}

			// 按渠道优先级选择未禁用且不在冷却中的候选; 没有目标时等待, 期间渠道恢复, 补齐授权或冷却到期即可让请求继续。
			// 只授权了图片接口的渠道讲不了对话协议, 也无从转换, 不参与选路。
			candidates := slices.DeleteFunc(op.GroupRouteCandidates(group, metadata.Model), func(candidate model.GroupRouteCandidate) bool {
				return !candidate.Available || candidate.Protocols&model.ProtocolsLLM == 0
			})
			target := pickRoute(group, metadata.Model, candidates)
			if target.GrantID == 0 {
				if !request.wait(ctx, group.RelayConfig.MemberRetryIntervalSeconds) {
					return
				}
				continue
			}

			// 授权缺失, 凭据被停用或两侧已被删除时等待, 配置可能很快被改回。
			// ChannelGrantGet 一次校验齐这几种情况, 取到的授权必然可直接转发, 无需再逐项检查。
			grant, err := op.ChannelGrantGet(target.GrantID)
			if err != nil {
				if !request.wait(ctx, group.RelayConfig.MemberRetryIntervalSeconds) {
					return
				}
				continue
			}
			channelModel := grant.ChannelModel
			channelKey := grant.ChannelKey

			// 渠道已被删除时同样等待。
			channel, err := op.ChannelGet(channelModel.ChannelID)
			if err != nil {
				if !request.wait(ctx, group.RelayConfig.MemberRetryIntervalSeconds) {
					return
				}
				continue
			}

			// 将本轮授权的上游模型写入请求体, 供同协议透传使用; 客户端用的可能是映射后的对外名称, 发往上游必须换回上游名称。
			// 跨协议转换由 sendConverted 在统一请求上换模型; Gemini 的模型在路径上, 透传地址由出站转换器按上游名称拼出,
			// 请求体多出 model 字段反会被 Gemini 上游当作未知字段拒绝。
			if format != llm.APIFormatGeminiContents {
				raw.Body, err = sjson.SetBytes(raw.Body, "model", channelModel.UpstreamName())
				if err != nil {
					request.markFailed(err, "", nil)
					rejectRequest(c, inbound, err)
					return
				}
			}
			// OpenAI Chat 流式响应需显式要求上游在末尾附带用量。
			if metadata.Streaming && format == llm.APIFormatOpenAIChatCompletion {
				raw.Body, err = sjson.SetBytes(raw.Body, "stream_options.include_usage", true)
				if err != nil {
					request.markFailed(err, "", nil)
					rejectRequest(c, inbound, err)
					return
				}
			}

			// 在渠道授权支持的协议内选出本轮上游协议, 按该协议的路径与授权绑定的凭据构造出站转换器。
			// 先于登记本轮目标: 选中的协议是本轮目标的一部分, 需与渠道和模型一并推给界面。
			outbound, targetProtocol, passthrough, err := buildOutbound(channel, grant, *channelKey, requestProtocol)

			// 为本轮上游调用建立独立取消入口并登记当前目标; 取消原因用于区分人工中止与响应超时。
			roundCtx, cancelRoundCause := context.WithCancelCause(ctx)
			// 人工中止和本轮完成都使用普通 canceled 原因, 超时回调则写入具体的超时错误。
			cancelRound := func() {
				cancelRoundCause(context.Canceled)
			}
			round := request.startRound(cancelRound, channel.Name+" · "+channelKey.Name, channelModel.UpstreamName(), targetProtocol, passthrough)

			roundStartedAt := time.Now() // 本轮上游调用的开始时间, 用于统计首个有效响应耗时。

			// 请求上游并等待首个有效响应: 非流式等待完整响应, 流式暂存启动事件直到输出开始或成功结束。
			// 同协议渠道原样直通, 跨协议渠道经转换后请求; 此时尚未写给客户端, 失败仍可换目标重试。
			var result *upstreamResponse
			if err == nil {
				timeoutSeconds := group.RelayConfig.MemberNonStreamResponseTimeoutSeconds // 非流式等待完整响应, 流式分支限制首个可提交响应的等待时间。
				timeoutErr := errors.New("upstream non-stream response timeout")          // 具体错误用于区分超时与人工中止。
				timeoutWhat := "non-stream response timeout"                                 // 超时后按本轮进展拼出可读原因时的前缀。
				if metadata.Streaming {
					timeoutSeconds = group.RelayConfig.MemberStreamFirstEventTimeoutSeconds
					timeoutErr = errors.New("upstream stream first event timeout")
					timeoutWhat = "stream first output timeout"
				}
				// 计时器取消本轮上下文, 让等待 HTTP 响应或暂存启动事件的调用及时返回。
				timeoutTimer := time.AfterFunc(time.Duration(timeoutSeconds)*time.Second, func() {
					cancelRoundCause(timeoutErr)
				})
				// 客户端与渠道协议一致时直接透传, 其余组合通过 pipeline 转换。
				if passthrough {
					result, err = sendPassthrough(roundCtx, format, raw, channel, outbound, metadata.Streaming, channelModel.UpstreamName(), round)
				} else {
					result, err = sendConverted(roundCtx, format, raw, channel, outbound, metadata.Streaming, channelModel.UpstreamName(), round)
				}
				// 上游调用返回即结束首响应等待; Stop 失败说明已到期, 主动取消可避免等待异步回调完成。
				if !timeoutTimer.Stop() {
					cancelRoundCause(timeoutErr)
				}
				if context.Cause(roundCtx) == timeoutErr {
					// 一句超时看不出请求是否已到上游; 按本轮进展说明卡在哪一步, 尤其是上游以 200 建流后只发启动事件甚至一个事件都不发。
					err = errors.New(describeStall(round, timeoutWhat, timeoutSeconds))
					// 超时与响应返回同时发生时舍弃尚未提交的流结果, 避免把超时误记为成功。
					if result != nil && result.events != nil {
						result.events.Close()
						if result.closeIdle != nil {
							result.closeIdle()
						}
					}
				}
			}

			if err != nil {
				// 父上下文结束说明客户端已经取消, 归还探测占用并以取消终态结束请求。
				// 先于 finishRound: 取消原因要按"仍在等待上游"的状态写出, 而不是一句 context canceled。
				if ctx.Err() != nil {
					releaseRouteProbe(group, metadata.Model, target.GrantID)
					request.markCanceled(ctx.Err(), "", nil)
					return
				}
				// 记录本轮上游调用已经结束及其失败原因。
				request.finishRound(err.Error())
				// 仅人工中止本轮时不计失败也不等待; 响应超时属于真实失败并消耗尝试次数。
				if context.Cause(roundCtx) == context.Canceled {
					releaseRouteProbe(group, metadata.Model, target.GrantID)
					continue
				}
				cancelRound()
				// 本轮真实失败只计入当前渠道和成员, 客户端取消与人工中止不计为渠道故障。
				metrics := model.StatsMetrics{WaitTime: time.Since(roundStartedAt).Milliseconds(), RequestFailed: 1}
				_ = op.ChannelStatsUpdate(channel.ID, metrics)
				_ = op.ChannelModelStatsUpdate(channelModel.ID, metrics)
				_ = op.ChannelKeyStatsUpdate(channelKey.ID, metrics)

				// 目标改变时重新开始累计该授权在本请求内的连续失败次数。
				if failedGrantID == target.GrantID {
					failures++
				} else {
					failedGrantID = target.GrantID
					failures = 1
				}
				// 达到总尝试次数时该授权进入冷却并立即重新选路, 否则等待后重试。
				if recordRouteFailure(group, metadata.Model, target, failures) {
					continue
				}
				if !request.wait(ctx, group.RelayConfig.MemberRetryIntervalSeconds) {
					return
				}
				continue
			}
			// 记录本轮已经取得可提交的上游响应。
			request.finishRound("")
			// 请求级取消可能与上游成功同时到达, 此时不应提交响应或继续重试。
			if ctx.Err() != nil {
				releaseRouteProbe(group, metadata.Model, target.GrantID)
				request.markCanceled(ctx.Err(), "", result.usage)
				return
			}
			roundWaitTime := time.Since(roundStartedAt).Milliseconds() // 流式响应统计到启动事件可以提交为止。
			// 上游成功后解除该授权的冷却与探测占用, 并按路由配置开始亲和。
			recordRouteSuccess(group, metadata.Model, target)
			// 同协议透传时原样返回上游响应头; 跨协议响应没有需要透传的响应头。
			for key, values := range result.header {
				c.Writer.Header()[key] = values
			}

			// 非流式响应已经完整取得, 提交后一次写给客户端。
			if !metadata.Streaming {
				cancelRound()
				if c.Writer.Header().Get("Content-Type") == "" {
					c.Header("Content-Type", "application/json")
				}
				// 非流式响应已有完整用量, 本轮渠道和成员统计可在提交前一次完成。
				metrics := usageMetrics(channelModel.Name, result.usage, 1)
				metrics.WaitTime = roundWaitTime
				metrics.RequestSuccess = 1
				_ = op.ChannelStatsUpdate(channel.ID, metrics)
				_ = op.ChannelModelStatsUpdate(channelModel.ID, metrics)
				_ = op.ChannelKeyStatsUpdate(channelKey.ID, metrics)
				request.markCommitted(false)
				request.trace.setClientResponseHead(http.StatusOK, c.Writer.Header())
				request.trace.appendClientResponse(string(result.body))
				n, err := c.Writer.Write(result.body)
				if err == nil && n != len(result.body) {
					err = io.ErrShortWrite
				}
				if err != nil {
					if ctx.Err() != nil {
						request.markCanceled(ctx.Err(), string(result.body), result.usage)
					} else {
						request.markFailed(err, string(result.body), result.usage)
					}
					return
				}
				request.markSucceeded(string(result.body), result.usage)
				return
			}

			// 首帧提交后仍需逐个事件判断协议终态: 上游发出结束事件后未必立即关闭响应体, 继续读取会一直阻塞到
			// 客户端断开, 从而把已完整交付的响应误判为 context canceled。
			if c.Writer.Header().Get("Content-Type") == "" {
				c.Header("Content-Type", "text/event-stream")
			}
			var encoded bytes.Buffer
			var chunks []*httpclient.StreamEvent
			event := result.first
			last := result.last // 已转发的最后一个事件是否已按客户端协议结束整个响应流。
			committed := false
			for {
				if event != nil {
					chunks = append(chunks, event)
					// 每个事件计一个输出字符供日志页展示, 按节流间隔发布。
					request.addOutput()
					encoded.Reset()
					if encodeErr := sse.Encode(&encoded, sse.Event{Id: event.LastEventID, Event: event.Type, Data: event.Data}); encodeErr != nil {
						err = encodeErr
						break
					}
					if !committed {
						request.markCommitted(true)
						request.trace.setClientResponseHead(http.StatusOK, c.Writer.Header())
						committed = true
					}
					request.trace.appendClientResponse(encoded.String())
					n, writeErr := c.Writer.Write(encoded.Bytes())
					if writeErr == nil && n != encoded.Len() {
						writeErr = io.ErrShortWrite
					}
					if writeErr != nil {
						err = writeErr
						break
					}
					c.Writer.Flush()
				}
				if last {
					break
				}
				if !result.events.Next() {
					err = result.events.Err()
					break
				}
				event = result.events.Current()
				// 已提交的响应不能再换目标重试, 结束事件自身携带的失败原样转发给客户端, 并在转发后作为本请求终态。
				last, err = inspectStreamEvent(format, event)
			}
			request.finishStream()
			result.events.Close()
			// 事件流已读完, 渠道专用代理的独占连接池到此归还。
			if result.closeIdle != nil {
				result.closeIdle()
			}
			cancelRound()
			// 使用客户端协议转换器聚合已转发事件, 统一取得最终响应正文和用量。
			responseBody, meta, aggregateErr := inbound.AggregateStreamChunks(context.WithoutCancel(ctx), chunks)
			if aggregateErr == nil {
				result.usage = meta.Usage
			}
			// 流式响应结束并聚合出用量后, 按最终结果完成本轮渠道和成员统计。
			units := int64(0) // 流中途失败的请求不按次计费。
			if err == nil {
				units = 1
			}
			metrics := usageMetrics(channelModel.Name, result.usage, units)
			metrics.WaitTime = roundWaitTime
			if err == nil {
				metrics.RequestSuccess = 1
			} else {
				metrics.RequestFailed = 1
			}
			_ = op.ChannelStatsUpdate(channel.ID, metrics)
			_ = op.ChannelModelStatsUpdate(channelModel.ID, metrics)
			_ = op.ChannelKeyStatsUpdate(channelKey.ID, metrics)
			if err != nil {
				if ctx.Err() != nil {
					request.markCanceled(ctx.Err(), string(responseBody), result.usage)
				} else {
					request.markFailed(err, string(responseBody), result.usage)
				}
				return
			}
			request.markSucceeded(string(responseBody), result.usage)
			return
		}
	}
}

// resolveModel 在 API Key 所属分组里定位请求的模型, 返回分组、命中的对外名称与客户端原写法 (仅近似匹配时非空)。
// 精确名称找不到时按规整后的写法再找一次 (claude-sonnet-5.5 对 claude-sonnet-5-5, glm-5-3 对 glm-5.3), 只认唯一命中;
// 之后选路, 统计与日志一律用命中的对外名称。分组里根本没有该模型, 或没有任何授权以 protocols 里的协议提供它时立即拒绝:
// 等待也不会出现, 后者多半是把图片模型发到了对话接口, 或反过来。
// API Key 限定了模型范围时只放行范围内的模型, 为空表示不限制; 白名单里写的是对外名称, 故在名称解析之后检查。
func resolveModel(c *gin.Context, name string, protocols model.Protocol) (model.Group, string, string, error) {
	group, err := op.GroupOfAPIKey(c.GetInt("api_key_group_id"))
	if err != nil {
		return model.Group{}, "", "", err
	}
	requested := ""
	if len(op.GroupRouteCandidates(group, name)) == 0 {
		resolved, ambiguous := op.GroupResolveModel(group, name)
		if resolved == "" {
			message := "model not found in group " + group.Name
			if len(ambiguous) > 0 {
				message = fmt.Sprintf("model %q is ambiguous in group %s, use one of: %s", name, group.Name, strings.Join(ambiguous, ", "))
			}
			return model.Group{}, "", "", errors.New(message)
		}
		requested, name = name, resolved
	}
	if !slices.ContainsFunc(op.GroupRouteCandidates(group, name), func(candidate model.GroupRouteCandidate) bool {
		return candidate.Protocols&protocols != 0
	}) {
		return model.Group{}, "", "", fmt.Errorf("model %q in group %s is not available on this endpoint: no channel grants it a matching protocol", name, group.Name)
	}
	if allowed, ok := c.Get("supported_models"); ok {
		if names, _ := allowed.([]string); len(names) > 0 && !slices.Contains(names, name) {
			return model.Group{}, "", "", errors.New("model not supported by this api key")
		}
	}
	return group, name, requested, nil
}

// rejectRequest 以客户端协议的错误格式返回请求级失败, 用于尚未登记状态因而无需定稿的请求。
func rejectRequest(c *gin.Context, inbound transformer.Inbound, err error) {
	response := inbound.TransformError(c.Request.Context(), &llm.ResponseError{
		StatusCode: http.StatusBadRequest,
		Detail:     llm.ErrorDetail{Message: err.Error(), Type: "invalid_request_error"},
	})
	c.Data(response.StatusCode, "application/json", response.Body)
	c.Abort()
}
