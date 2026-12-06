package relay

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/bestruirui/octopus/internal/model"
	"github.com/looplj/axonhub/llm"
	"github.com/looplj/axonhub/llm/httpclient"
)

// ProtocolTestResult 是一次协议连通测试的结果。
type ProtocolTestResult struct {
	OK         bool   `json:"ok"`          // 上游以 2xx 返回且响应能按该协议解析。
	LatencyMs  int64  `json:"latency_ms"`  // 从发出请求到解析完响应的耗时。
	StatusCode int    `json:"status_code"` // 上游 HTTP 状态码, 未取得响应时为 0。
	Error      string `json:"error"`       // 失败原因, 含上游响应正文的开头部分。
}

// probeMaxTokens 给测试请求留的输出上限: OpenAI Responses 要求 max_output_tokens 不小于 16。
const probeMaxTokens int64 = 32

// TestProtocol 用指定凭据与模型向渠道的某个协议端点发一次最小的非流式对话请求。
// 判定只看连通: 上游 2xx 且响应能按该协议解析即为支持; 不做 validateResponse 那样的终态校验,
// 推理模型在 32 token 上限下常以 length 截断结束, 那说明输出不完整而非协议不通。
// 请求经与转发相同的出站转换器, 渠道参数覆盖与自定义 Header 也一并应用, 测通即代表转发时同样能通。
func TestProtocol(ctx context.Context, channel model.Channel, key, modelName string, protocol model.Protocol) ProtocolTestResult {
	if protocol == model.ProtocolOpenAIImage {
		return testImageProtocol(ctx, channel, key, modelName)
	}
	outbound, _, _, err := buildOutbound(channel, model.ChannelGrant{Protocols: protocol}, model.ChannelKey{ChannelKeyConfig: model.ChannelKeyConfig{Key: key}}, protocol)
	if err != nil {
		return ProtocolTestResult{Error: err.Error()}
	}
	text := "ping"
	maxTokens := probeMaxTokens
	streaming := false
	request, err := outbound.TransformRequest(ctx, &llm.Request{
		Model:     modelName,
		Messages:  []llm.Message{{Role: "user", Content: llm.MessageContent{Content: &text}}},
		MaxTokens: &maxTokens,
		Stream:    &streaming,
	})
	if err != nil {
		return ProtocolTestResult{Error: fmt.Sprintf("build request: %v", err)}
	}
	if err := applyChannelConfig(channel, request); err != nil {
		return ProtocolTestResult{Error: err.Error()}
	}
	client, closeIdle, err := resolveUpstreamClient(channel)
	if err != nil {
		return ProtocolTestResult{Error: err.Error()}
	}
	if closeIdle != nil {
		defer closeIdle()
	}

	startedAt := time.Now()
	response, err := httpclient.NewHttpClientWithClient(client).Do(ctx, request)
	if err != nil {
		result := ProtocolTestResult{LatencyMs: time.Since(startedAt).Milliseconds(), Error: err.Error()}
		var failure *httpclient.Error
		if errors.As(err, &failure) {
			result.StatusCode = failure.StatusCode
			if len(failure.Body) > 0 {
				result.Error = fmt.Sprintf("%v: %s", err, truncate(failure.Body, 300))
			}
		}
		return result
	}
	result := ProtocolTestResult{LatencyMs: time.Since(startedAt).Milliseconds(), StatusCode: response.StatusCode}
	if _, err := outbound.TransformResponse(ctx, response); err != nil {
		result.Error = fmt.Sprintf("parse response: %v: %s", err, truncate(response.Body, 300))
		return result
	}
	result.OK = true
	return result
}

// truncate 截取正文开头, 部分上游出错时返回整页 HTML, 全文带到界面上无用。
func truncate(body []byte, limit int) string {
	if len(body) <= limit {
		return string(body)
	}
	return string(body[:limit]) + "..."
}

// testImageProtocol 以最低画质真实生成一张图来测图片接口, 会产生一次生图费用, 故界面不在自动检测里跑它。
// 有的模型不认 quality=low (如 dall-e 系列), 被以 400 拒绝且提到 quality 时去掉该参数再试一次。
func testImageProtocol(ctx context.Context, channel model.Channel, key, modelName string) ProtocolTestResult {
	payloads := []string{
		`{"prompt":"a small green sprout, flat icon","n":1,"size":"1024x1024","quality":"low"}`,
		`{"prompt":"a small green sprout, flat icon","n":1,"size":"1024x1024"}`,
	}
	var result ProtocolTestResult
	for i, payload := range payloads {
		raw := &httpclient.Request{Method: http.MethodPost, Headers: http.Header{"Content-Type": []string{"application/json"}}, Body: []byte(payload)}
		startedAt := time.Now()
		_, _, err := sendImage(ctx, "generations", imageBody{}, raw, channel, key, modelName, nil)
		result = ProtocolTestResult{LatencyMs: time.Since(startedAt).Milliseconds()}
		if err == nil {
			result.OK, result.StatusCode = true, http.StatusOK
			return result
		}
		result.Error = err.Error()
		var failure *httpclient.Error
		if errors.As(err, &failure) {
			result.StatusCode = failure.StatusCode
		}
		if i == 0 && result.StatusCode == http.StatusBadRequest && strings.Contains(strings.ToLower(result.Error), "quality") {
			continue
		}
		break
	}
	return result
}
