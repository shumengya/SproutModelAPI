package relay

import (
	"fmt"
	"net/http"
	"net/url"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/bestruirui/octopus/internal/model"
	"github.com/looplj/axonhub/llm/httpclient"
	"github.com/tidwall/gjson"
)

// 链路记录的容量上限: 日志页最多保留 50 条已结束请求, 单条请求的正文与事件各截到 512KB,
// 轮次只留最近 20 轮 (请求在上游全挂时会无限重试), 以免长上下文请求把进程内存撑大。
const (
	traceBodyLimit  = 512 << 10
	traceRoundLimit = 20
	traceEventTypes = 8 // 每轮记下的前若干个上游事件类型, 用于诊断"只收到启动事件"。
)

// HTTPTrace 是一次 HTTP 交互的一侧: 请求或响应。头里的凭据一律打码。
type HTTPTrace struct {
	Method     string            `json:"method,omitempty"`      // 请求方法, 仅请求侧。
	URL        string            `json:"url,omitempty"`         // 完整地址, 仅请求侧; 查询参数里的凭据已打码。
	StatusCode int               `json:"status_code,omitempty"` // 状态码, 仅响应侧; 0 表示尚未收到响应头或无从得知。
	Headers    map[string]string `json:"headers,omitempty"`     // 请求头或响应头。
	Body       string            `json:"body"`                  // 正文; 流式响应为按原样拼接的 SSE 事件。
	Truncated  bool              `json:"truncated,omitempty"`   // 正文超过上限被截断。
	BodyRef    string            `json:"body_ref,omitempty"`    // 仅出现在落盘文件里: 正文与另一处完全相同时只存引用, 读取时还原。
	// 记录期间正文写在这里, 由 materialized 转成 Body。
	// 流式响应每个事件追加一次, 若直接 Body += text, 每次都要整段复制: 一个 512KB 的正文累计复制约 700MB,
	// 并发时 GC 压力直接拖慢转发。
	buf []byte
}

// appendBody 追加正文, 超过上限的部分丢弃并标记截断。
func (h *HTTPTrace) appendBody(text string) {
	if h.Truncated {
		return
	}
	if len(h.buf)+len(text) > traceBodyLimit {
		h.buf = append(h.buf, text[:max(0, traceBodyLimit-len(h.buf))]...)
		h.Truncated = true
		return
	}
	h.buf = append(h.buf, text...)
}

// setBody 整体写入正文, 超过上限时截断。
func (h *HTTPTrace) setBody(body []byte) {
	h.buf, h.Truncated = h.buf[:0], false
	h.appendBody(string(body))
}

// materialized 返回把记录缓冲转成 Body 的副本, 供序列化; 副本不再引用缓冲, 之后的追加不影响它。
func (h HTTPTrace) materialized() HTTPTrace {
	h.Body = string(h.buf)
	h.buf = nil
	return h
}

// RoundTrace 是一轮上游调用的完整记录。
type RoundTrace struct {
	Round       int            `json:"round"`             // 轮次序号, 与请求状态的 round 对应。
	StartedAt   time.Time      `json:"started_at"`        // 本轮开始时间。
	DurationMs  int64          `json:"duration_ms"`       // 本轮耗时, 进行中为 0。
	ChannelKey  string         `json:"channel_key"`       // 渠道名称与凭据名称。
	Model       string         `json:"model"`             // 实际请求的上游模型名。
	Protocol    model.Protocol `json:"protocol"`          // 本轮上游协议。
	Passthrough bool           `json:"passthrough"`       // 是否同协议透传; 否则经协议转换。
	Request     HTTPTrace      `json:"upstream_request"`  // 发往上游的请求。
	Response    HTTPTrace      `json:"upstream_response"` // 上游的响应。
	Connected   bool           `json:"connected"`         // 已收到上游的成功响应头。
	Events      int            `json:"events"`            // 收到的上游流事件数。
	EventTypes  []string       `json:"event_types"`       // 前若干个上游事件的类型。
	Error       string         `json:"error,omitempty"`   // 本轮失败原因。
}

// RequestTrace 是一个请求的完整链路记录: 客户端请求, 各轮上游往返与回给客户端的响应。
type RequestTrace struct {
	ClientRequest  HTTPTrace    `json:"client_request"`  // 客户端发来的请求。
	ClientResponse HTTPTrace    `json:"client_response"` // 回给客户端的响应; 流式为实际写出的 SSE 事件。
	Rounds         []RoundTrace `json:"rounds"`          // 各轮上游调用, 只保留最近若干轮。
	DroppedRounds  int          `json:"dropped_rounds"`  // 因超出上限被丢弃的早期轮次数。
}

// traceRecorder 收集一个请求的链路记录; 写入来自转发协程, 读取来自日志接口, 故自带锁。
type traceRecorder struct {
	mu    sync.Mutex
	trace RequestTrace
}

// roundRecorder 是 traceRecorder 中某一轮的写入入口; 零值 (nil) 可安全调用, 便于测试接口等无需记录的调用方。
type roundRecorder struct {
	owner *traceRecorder
	index int // 本轮在 owner.trace.Rounds 中的位置; 早期轮次被丢弃时随之前移。
	round int
}

// headerMap 把 HTTP 头展开成单值映射并给凭据打码, 多值以逗号连接。
func headerMap(headers http.Header) map[string]string {
	if len(headers) == 0 {
		return nil
	}
	masked := httpclient.MaskSensitiveHeaders(headers)
	out := make(map[string]string, len(masked))
	keys := make([]string, 0, len(masked))
	for key := range masked {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	for _, key := range keys {
		out[key] = strings.Join(masked[key], ", ")
	}
	return out
}

// maskedURL 拼出带查询参数的地址, 并把 Gemini 风格的 key 查询参数打码。
func maskedURL(raw string, query url.Values) string {
	parsed, err := url.Parse(raw)
	if err != nil {
		return raw
	}
	values := parsed.Query()
	for key, items := range query {
		for _, item := range items {
			values.Add(key, item)
		}
	}
	if values.Has("key") {
		values.Set("key", "******")
	}
	parsed.RawQuery = values.Encode()
	return parsed.String()
}

// setClientRequest 记录客户端请求。
func (t *traceRecorder) setClientRequest(raw *httpclient.Request) {
	t.mu.Lock()
	defer t.mu.Unlock()

	t.trace.ClientRequest = HTTPTrace{Method: raw.Method, URL: maskedURL(raw.Path, raw.Query), Headers: headerMap(raw.Headers)}
	t.trace.ClientRequest.setBody(raw.Body)
}

// setClientResponseHead 记录回给客户端的状态码与响应头。
func (t *traceRecorder) setClientResponseHead(status int, headers http.Header) {
	t.mu.Lock()
	defer t.mu.Unlock()

	t.trace.ClientResponse.StatusCode = status
	t.trace.ClientResponse.Headers = headerMap(headers)
}

// appendClientResponse 追加回给客户端的正文或 SSE 事件。
func (t *traceRecorder) appendClientResponse(text string) {
	t.mu.Lock()
	defer t.mu.Unlock()

	t.trace.ClientResponse.appendBody(text)
}

// startRound 新建一轮记录, 超出上限时丢弃最早的一轮。
func (t *traceRecorder) startRound(round int, channelKey, modelName string, protocol model.Protocol, passthrough bool) *roundRecorder {
	t.mu.Lock()
	defer t.mu.Unlock()

	if len(t.trace.Rounds) >= traceRoundLimit {
		t.trace.Rounds = append([]RoundTrace(nil), t.trace.Rounds[1:]...)
		t.trace.DroppedRounds++
	}
	t.trace.Rounds = append(t.trace.Rounds, RoundTrace{
		Round:       round,
		StartedAt:   time.Now(),
		ChannelKey:  channelKey,
		Model:       modelName,
		Protocol:    protocol,
		Passthrough: passthrough,
		EventTypes:  []string{},
	})
	return &roundRecorder{owner: t, round: round}
}

// snapshot 返回链路记录的深拷贝, 供日志接口序列化。
func (t *traceRecorder) snapshot() RequestTrace {
	t.mu.Lock()
	defer t.mu.Unlock()

	out := t.trace
	out.ClientRequest = out.ClientRequest.materialized()
	out.ClientResponse = out.ClientResponse.materialized()
	out.Rounds = make([]RoundTrace, len(t.trace.Rounds))
	for i, round := range t.trace.Rounds {
		// 不能写 append([]string(nil), ...): 尚未收到事件时会得到 nil, 序列化成 null, 前端读 .length 直接白屏。
		round.EventTypes = slices.Clone(round.EventTypes)
		round.Request = round.Request.materialized()
		round.Response = round.Response.materialized()
		out.Rounds[i] = round
	}
	return out
}

// with 在持锁状态下定位本轮记录并执行 fn; 本轮已因超出上限被丢弃时不做任何事。
func (r *roundRecorder) with(fn func(round *RoundTrace)) {
	if r == nil {
		return
	}
	r.owner.mu.Lock()
	defer r.owner.mu.Unlock()

	for i := range r.owner.trace.Rounds {
		if r.owner.trace.Rounds[i].Round == r.round {
			fn(&r.owner.trace.Rounds[i])
			return
		}
	}
}

// setRequest 记录发往上游的请求; 认证若尚未写进请求头, 补一行打码的认证头, 说明请求确实带了凭据。
func (r *roundRecorder) setRequest(request *httpclient.Request) {
	r.with(func(round *RoundTrace) {
		headers := request.Headers.Clone()
		if headers == nil {
			headers = http.Header{}
		}
		if request.Auth != nil {
			key := request.Auth.HeaderKey
			if key == "" {
				key = "Authorization"
			}
			if headers.Get(key) == "" {
				headers.Set(key, "******")
			}
		}
		round.Request = HTTPTrace{Method: request.Method, URL: maskedURL(request.URL, request.Query), Headers: headerMap(headers)}
		body := request.Body
		if len(body) == 0 {
			body = request.JSONBody
		}
		round.Request.setBody(body)
	})
}

// setResponse 记录上游的状态码, 响应头与完整正文 (非流式或错误响应)。
func (r *roundRecorder) setResponse(status int, headers http.Header, body []byte) {
	r.with(func(round *RoundTrace) {
		round.Response.StatusCode = status
		if headers != nil {
			round.Response.Headers = headerMap(headers)
		}
		round.Response.setBody(body)
		round.Connected = round.Connected || (status >= 200 && status < 300)
	})
}

// setConnected 记录已收到上游的成功流式响应头; status 为 0 表示经转换流程时无从得知具体状态码。
func (r *roundRecorder) setConnected(status int, headers http.Header) {
	r.with(func(round *RoundTrace) {
		round.Connected = true
		if status != 0 {
			round.Response.StatusCode = status
		}
		if headers != nil {
			round.Response.Headers = headerMap(headers)
		}
	})
}

// addEvent 记录一个上游流事件: 按 SSE 原样拼进响应正文, 并计数与记下前若干个事件类型。
func (r *roundRecorder) addEvent(event *httpclient.StreamEvent) {
	if event == nil {
		return
	}
	r.with(func(round *RoundTrace) {
		round.Events++
		if len(round.EventTypes) < traceEventTypes {
			round.EventTypes = append(round.EventTypes, streamEventType(event))
		}
		var text strings.Builder
		if event.Type != "" {
			text.WriteString("event: " + event.Type + "\n")
		}
		text.WriteString("data: ")
		text.Write(event.Data)
		text.WriteString("\n\n")
		round.Response.appendBody(text.String())
	})
}

// finish 写入本轮耗时与失败原因。
func (r *roundRecorder) finish(errText string) {
	r.with(func(round *RoundTrace) {
		round.DurationMs = time.Since(round.StartedAt).Milliseconds()
		round.Error = errText
	})
}

// progress 返回本轮到目前为止的进展, 供超时与断流时拼出可读的失败原因。
func (r *roundRecorder) progress() (connected bool, status int, events int, types []string) {
	r.with(func(round *RoundTrace) {
		connected, status, events = round.Connected, round.Response.StatusCode, round.Events
		types = append([]string(nil), round.EventTypes...)
	})
	return
}

// streamEventType 取事件的类型: SSE 事件名优先, 否则取正文里的 type 字段, 都没有时按数据开头猜一个标签。
func streamEventType(event *httpclient.StreamEvent) string {
	if event.Type != "" {
		return event.Type
	}
	if name := jsonTypeField(event.Data); name != "" {
		return name
	}
	if len(event.Data) == 0 {
		return "(empty)"
	}
	return "data"
}

// jsonTypeField 取 JSON 正文顶层的 type 字段, 不是 JSON 或没有该字段时返回空串。
func jsonTypeField(data []byte) string {
	return gjson.GetBytes(data, "type").String()
}

// describeStall 把"等不到可提交的输出"的情况写成可读的失败原因: 是连响应头都没有, 还是连上了却不发输出。
// 上游以 200 建立流后只发启动事件甚至一个事件都不发, 常见于上游风控静默拦截, 这种情况尤其要说清楚,
// 否则日志上只有一句超时, 看不出请求已经到了上游。
func describeStall(round *roundRecorder, what string, seconds int) string {
	connected, status, events, types := round.progress()
	switch {
	case !connected && status == 0:
		return fmt.Sprintf("%s: no response headers from upstream within %ds", what, seconds)
	case events == 0:
		return fmt.Sprintf("%s: upstream accepted the request (HTTP %s) but sent no event within %ds; it may have silently blocked the request", what, statusText(status), seconds)
	default:
		return fmt.Sprintf("%s: upstream accepted the request (HTTP %s) but sent only %d startup event(s) without any output within %ds [%s]; it may have silently blocked the request", what, statusText(status), events, seconds, strings.Join(types, ", "))
	}
}

// describeEarlyEOF 说明上游在给出任何输出前就关闭了流: 一个事件都没发, 还是只发了启动事件。
func describeEarlyEOF(round *roundRecorder) string {
	_, status, events, types := round.progress()
	if events == 0 {
		return fmt.Sprintf("upstream closed the stream (HTTP %s) without sending any event", statusText(status))
	}
	return fmt.Sprintf("upstream closed the stream (HTTP %s) after %d startup event(s) without any output [%s]", statusText(status), events, strings.Join(types, ", "))
}

// statusText 格式化状态码; 经转换流程时只知道连上了, 不知道具体状态码。
func statusText(status int) string {
	if status == 0 {
		return "2xx"
	}
	return fmt.Sprint(status)
}
