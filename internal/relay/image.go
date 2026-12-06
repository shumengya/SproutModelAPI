package relay

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/bestruirui/octopus/internal/model"
	"github.com/bestruirui/octopus/internal/op"
	"github.com/bestruirui/octopus/internal/promptguard"
	"github.com/gin-gonic/gin"
	"github.com/looplj/axonhub/llm/httpclient"
	"github.com/looplj/axonhub/llm/transformer/openai"
)

// ForwardImage 转发 OpenAI 图片接口, action 为 generations 或 edits。图片接口不做跨协议转换:
// 只在授权带 Image 协议的渠道间选路, 请求原样透传, 只换模型名与凭据; 选路、重试、冷却与统计与对话接口一致。
// 按次价格按实际生成的张数计费。流式生图 (stream: true) 暂不支持, 直接拒绝。
func ForwardImage(action string) gin.HandlerFunc {
	errorFormat := openai.NewInboundTransformer() // 只借它按 OpenAI 格式写错误。
	return func(c *gin.Context) {
		raw, err := httpclient.ReadHTTPRequest(c.Request)
		if err != nil {
			rejectRequest(c, errorFormat, err)
			return
		}
		// key 是客户端访问本服务的凭据, 不能随查询参数透传给上游。
		raw.Query.Del("key")
		parsed, err := parseImageBody(raw.Headers.Get("Content-Type"), raw.Body)
		if err != nil {
			rejectRequest(c, errorFormat, err)
			return
		}
		if parsed.model == "" {
			rejectRequest(c, errorFormat, errors.New("model is required"))
			return
		}
		if parsed.stream {
			rejectRequest(c, errorFormat, errors.New("streaming image responses are not supported by this gateway, set stream to false"))
			return
		}
		group, modelName, requestedModel, err := resolveModel(c, parsed.model, model.ProtocolOpenAIImage)
		if err != nil {
			rejectRequest(c, errorFormat, err)
			return
		}
		groupID := group.ID

		// 提示词拦截: 图片提示词同样要检查。multipart (编辑接口上传图片) 只能按原文拦截, 不能替换, 否则会改坏分段正文。
		guardedBody, guardHit := promptguard.Apply(raw.Body, op.PromptGuardRules())
		blocked := guardHit != nil && guardHit.Action == model.PromptRuleBlock
		if !blocked {
			raw.Body = guardedBody
		}
		request := newRequestState(c.Request.Context(), modelName, requestedModel, "", group.ID, model.ProtocolOpenAIImage, parsed.summary, c.GetInt("api_key_id"))
		traced := *raw
		traced.Body = []byte(parsed.summary)
		request.trace.setClientRequest(&traced)
		ctx := request.requestCtx

		// 命中拦截规则的请求仍登记为一条失败记录, 随后按 OpenAI 图片接口的错误格式返回原因。
		if blocked {
			rejectErr := guardHit.Error()
			request.markFailed(rejectErr, "", nil)
			rejectRequest(c, errorFormat, rejectErr)
			return
		}
		failedGrantID, failures := 0, 0 // 当前累计连续失败次数的授权 ID, 及该授权包含首次请求的连续失败次数。

		for {
			if ctx.Err() != nil {
				request.markCanceled(ctx.Err(), "", nil)
				return
			}
			// 分组、授权与渠道随时可改, 每轮重新读取; 取不到或暂时没有可用目标时等待, 与对话接口相同。
			if group, err = op.GroupGet(groupID); err != nil {
				if !request.wait(ctx, model.DefaultGroupRelayConfig().MemberRetryIntervalSeconds) {
					return
				}
				continue
			}
			candidates := slices.DeleteFunc(op.GroupRouteCandidates(group, modelName), func(candidate model.GroupRouteCandidate) bool {
				return !candidate.Available || candidate.Protocols&model.ProtocolOpenAIImage == 0
			})
			target := pickRoute(group, modelName, candidates)
			grant, grantErr := op.ChannelGrantGet(target.GrantID)
			var channel model.Channel
			if grantErr == nil {
				channel, grantErr = op.ChannelGet(grant.ChannelModel.ChannelID)
			}
			if target.GrantID == 0 || grantErr != nil {
				if !request.wait(ctx, group.RelayConfig.MemberRetryIntervalSeconds) {
					return
				}
				continue
			}
			channelModel, channelKey := grant.ChannelModel, grant.ChannelKey

			roundCtx, cancelRoundCause := context.WithCancelCause(ctx)
			cancelRound := func() { cancelRoundCause(context.Canceled) }
			round := request.startRound(cancelRound, channel.Name+" · "+channelKey.Name, channelModel.UpstreamName(), model.ProtocolOpenAIImage, true)
			roundStartedAt := time.Now()
			// 生图耗时长, 沿用分组的非流式超时 (默认 120 秒)。
			timeoutSeconds := group.RelayConfig.MemberNonStreamResponseTimeoutSeconds
			timeoutErr := errors.New("upstream image response timeout")
			timer := time.AfterFunc(time.Duration(timeoutSeconds)*time.Second, func() { cancelRoundCause(timeoutErr) })
			result, images, err := sendImage(roundCtx, action, parsed, raw, channel, channelKey.Key, channelModel.UpstreamName(), round)
			if !timer.Stop() {
				cancelRoundCause(timeoutErr)
			}
			if context.Cause(roundCtx) == timeoutErr {
				err = errors.New(describeStall(round, "image response timeout", timeoutSeconds))
			}

			if err != nil {
				if ctx.Err() != nil {
					releaseRouteProbe(group, modelName, target.GrantID)
					request.markCanceled(ctx.Err(), "", nil)
					return
				}
				request.finishRound(err.Error())
				// 仅人工中止本轮时不计失败也不等待。
				if context.Cause(roundCtx) == context.Canceled {
					releaseRouteProbe(group, modelName, target.GrantID)
					continue
				}
				cancelRound()
				metrics := model.StatsMetrics{WaitTime: time.Since(roundStartedAt).Milliseconds(), RequestFailed: 1}
				_ = op.ChannelStatsUpdate(channel.ID, metrics)
				_ = op.ChannelModelStatsUpdate(channelModel.ID, metrics)
				_ = op.ChannelKeyStatsUpdate(channelKey.ID, metrics)
				if failedGrantID == target.GrantID {
					failures++
				} else {
					failedGrantID, failures = target.GrantID, 1
				}
				if recordRouteFailure(group, modelName, target, failures) {
					continue
				}
				if !request.wait(ctx, group.RelayConfig.MemberRetryIntervalSeconds) {
					return
				}
				continue
			}
			cancelRound()
			request.finishRound("")
			if ctx.Err() != nil {
				releaseRouteProbe(group, modelName, target.GrantID)
				request.markCanceled(ctx.Err(), "", result.usage)
				return
			}
			recordRouteSuccess(group, modelName, target)

			metrics := usageMetrics(channelModel.Name, result.usage, images)
			metrics.WaitTime = time.Since(roundStartedAt).Milliseconds()
			metrics.RequestSuccess = 1
			_ = op.ChannelStatsUpdate(channel.ID, metrics)
			_ = op.ChannelModelStatsUpdate(channelModel.ID, metrics)
			_ = op.ChannelKeyStatsUpdate(channelKey.ID, metrics)
			request.setBilledUnits(images)

			for key, values := range result.header {
				c.Writer.Header()[key] = values
			}
			if c.Writer.Header().Get("Content-Type") == "" {
				c.Header("Content-Type", "application/json")
			}
			logged := string(redactLargeStrings(result.body))
			request.markCommitted(false)
			request.trace.setClientResponseHead(http.StatusOK, c.Writer.Header())
			request.trace.appendClientResponse(logged)
			n, err := c.Writer.Write(result.body)
			if err == nil && n != len(result.body) {
				err = io.ErrShortWrite
			}
			if err != nil {
				if ctx.Err() != nil {
					request.markCanceled(ctx.Err(), logged, result.usage)
				} else {
					request.markFailed(err, logged, result.usage)
				}
				return
			}
			request.markSucceeded(logged, result.usage)
			return
		}
	}
}

// sendImage 把图片请求透传给渠道的图片接口: 地址为 {base_url}{openai_image_path}/{action}, 只换模型名与凭据,
// 客户端的其余请求头照常透传。返回上游响应与生成的张数; 上游 2xx 却没有返回任何图片时按失败处理, 好换渠道重试。
func sendImage(ctx context.Context, action string, parsed imageBody, raw *httpclient.Request, channel model.Channel, apiKey, upstreamModel string, round *roundRecorder) (*upstreamResponse, int64, error) {
	body, err := parsed.withModel(raw.Body, upstreamModel)
	if err != nil {
		return nil, 0, err
	}
	contentType := raw.Headers.Get("Content-Type")
	if contentType == "" {
		contentType = "application/json"
	}
	request := httpclient.MergeInboundRequest(&httpclient.Request{
		Method:  http.MethodPost,
		URL:     strings.TrimRight(channel.BaseURL, "/") + channel.OpenAIImagePath + "/" + action,
		Headers: http.Header{"Content-Type": []string{contentType}},
		Body:    body,
		Auth:    &httpclient.AuthConfig{Type: httpclient.AuthTypeBearer, APIKey: apiKey},
	}, raw)
	if userAgent := raw.Headers.Get("User-Agent"); userAgent != "" {
		request.Headers.Set("User-Agent", userAgent)
	}
	if request, err = httpclient.FinalizeAuthHeaders(request); err != nil {
		return nil, 0, err
	}
	// 参数覆盖按 JSON 路径改写请求体, 不适用于 multipart 正文, 此时只应用自定义 Header。
	configured := channel
	if parsed.multipart {
		configured.ParamOverride = ""
	}
	if err := applyChannelConfig(configured, request); err != nil {
		return nil, 0, err
	}
	// 链路里不存图片本身。
	traced := *request
	traced.Body = redactLargeStrings(request.Body)
	if parsed.multipart {
		traced.Body = []byte(parsed.summary)
	}
	round.setRequest(&traced)

	client, closeIdle, err := resolveUpstreamClient(channel)
	if err != nil {
		return nil, 0, err
	}
	if closeIdle != nil {
		defer closeIdle()
	}
	response, err := httpclient.NewHttpClientWithClient(client).Do(ctx, request)
	if err != nil {
		var failure *httpclient.Error
		if errors.As(err, &failure) {
			round.setResponse(failure.StatusCode, failure.Headers, redactLargeStrings(failure.Body))
			if len(failure.Body) > 0 {
				return nil, 0, fmt.Errorf("%w: %s", err, truncate(failure.Body, 1000))
			}
		}
		return nil, 0, err
	}
	round.setResponse(response.StatusCode, response.Headers, redactLargeStrings(response.Body))
	images, usage := imageResult(response.Body)
	if images == 0 {
		return nil, 0, fmt.Errorf("upstream returned no images: %s", truncate(redactLargeStrings(response.Body), 1000))
	}
	return &upstreamResponse{body: slices.Clone(response.Body), header: response.Headers.Clone(), usage: usage}, images, nil
}
