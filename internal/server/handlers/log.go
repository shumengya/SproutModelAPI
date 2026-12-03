package handlers

import (
	"net/http"
	"runtime"
	"strconv"
	"time"

	"github.com/bestruirui/octopus/internal/relay"
	"github.com/bestruirui/octopus/internal/server/middleware"
	"github.com/bestruirui/octopus/internal/server/resp"
	"github.com/bestruirui/octopus/internal/server/router"
	"github.com/gin-contrib/sse"
	"github.com/gin-gonic/gin"
)

func init() {
	router.NewGroupRouter("/api/v1/log").
		Use(middleware.Auth()).
		AddRoute(
			router.NewRoute("/overview/stream", http.MethodGet).
				Handle(streamOverview),
		).
		AddRoute(
			router.NewRoute("/request-body/:id", http.MethodGet).
				Handle(getRequestBody),
		).
		AddRoute(
			router.NewRoute("/response-body/:id", http.MethodGet).
				Handle(getResponseBody),
		).
		AddRoute(
			router.NewRoute("/history", http.MethodGet).
				Handle(getHistory),
		).
		AddRoute(
			router.NewRoute("/trace/:id", http.MethodGet).
				Handle(getTrace),
		).
		AddRoute(
			router.NewRoute("/stop/:id", http.MethodPost).
				Handle(stopRequest),
		).
		AddRoute(
			router.NewRoute("/stop/:id/:round", http.MethodPost).
				Handle(stopRequest),
		).
		AddRoute(
			router.NewRoute("/clear", http.MethodDelete).
				Handle(clearLog),
		)
}

// stopRequest 按是否提供轮次参数, 中止单个轮次或整个请求。
func stopRequest(c *gin.Context) {
	requestID, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil {
		resp.Error(c, http.StatusBadRequest, "invalid request id")
		return
	}
	if roundText := c.Param("round"); roundText != "" {
		round, err := strconv.Atoi(roundText)
		if err != nil || round < 1 {
			resp.Error(c, http.StatusBadRequest, "invalid round")
			return
		}
		relay.Interrupt(requestID, round)
	} else {
		relay.CancelRequest(requestID)
	}
	c.Status(http.StatusNoContent)
}

// clearLog 删除全部已完成的请求记录 (含已落盘的历史与链路文件)，并在释放记录引用后主动执行垃圾回收。
func clearLog(c *gin.Context) {
	if err := relay.Clear(); err != nil {
		resp.Error(c, http.StatusInternalServerError, err.Error())
		return
	}
	runtime.GC()
	c.Status(http.StatusNoContent)
}

// getRequestBody 返回指定请求的原始请求体。
func getRequestBody(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil {
		resp.Error(c, http.StatusBadRequest, "invalid request id")
		return
	}
	resp.Success(c, relay.RequestBody(id))
}

// getHistory 按 ID 倒序分页返回已落盘的请求摘要; before 为上一页最小的 ID, 留空从最新开始。
// 实时状态流只带内存里的最近 50 条, 更早的与重启前的请求从这里翻。
func getHistory(c *gin.Context) {
	var before uint64
	if text := c.Query("before"); text != "" {
		parsed, err := strconv.ParseUint(text, 10, 64)
		if err != nil {
			resp.Error(c, http.StatusBadRequest, "invalid before")
			return
		}
		before = parsed
	}
	limit := 50
	if text := c.Query("limit"); text != "" {
		parsed, err := strconv.Atoi(text)
		if err != nil || parsed < 1 || parsed > 200 {
			resp.Error(c, http.StatusBadRequest, "limit must be 1-200")
			return
		}
		limit = parsed
	}
	logs, err := relay.History(c.Request.Context(), before, limit)
	if err != nil {
		resp.Error(c, http.StatusInternalServerError, err.Error())
		return
	}
	resp.Success(c, logs)
}

// getTrace 返回指定请求的完整链路: 客户端请求, 各轮发往上游的请求与上游响应, 以及回给客户端的响应。
// 不进状态流: 正文与事件可能有几百 KB, 只在打开详情时按需拉取。
func getTrace(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil {
		resp.Error(c, http.StatusBadRequest, "invalid request id")
		return
	}
	trace, ok := relay.Trace(id)
	if !ok {
		resp.Error(c, http.StatusNotFound, "request not found")
		return
	}
	resp.Success(c, trace)
}

// getResponseBody 返回指定请求当前保存的响应体。
func getResponseBody(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil {
		resp.Error(c, http.StatusBadRequest, "invalid request id")
		return
	}
	resp.Success(c, relay.ResponseBody(id))
}

// streamOverview 逐条发送建立连接时的概览及后续请求更新。
func streamOverview(c *gin.Context) {
	prepareSSE(c)
	snapshot, updates := relay.OpenRequestStream()
	defer relay.CloseRequestStream(updates)
	if len(snapshot) == 0 {
		// Flush a real SSE comment so proxies forward the empty-state response immediately.
		if _, err := c.Writer.Write([]byte(": connected\n\n")); err != nil {
			return
		}
		c.Writer.Flush()
	}
	for _, request := range snapshot {
		if err := sse.Encode(c.Writer, sse.Event{Event: "log", Data: request}); err != nil {
			return
		}
		c.Writer.Flush()
	}

	heartbeat := time.NewTicker(15 * time.Second)
	defer heartbeat.Stop()
	for {
		select {
		case <-c.Request.Context().Done():
			return
		case <-heartbeat.C:
			if _, err := c.Writer.Write([]byte(": ping\n\n")); err != nil {
				return
			}
			c.Writer.Flush()
		case request, ok := <-updates:
			if !ok {
				return
			}
			if err := sse.Encode(c.Writer, sse.Event{Event: "log", Data: request}); err != nil {
				return
			}
			c.Writer.Flush()
		}
	}
}

// prepareSSE 设置实时日志连接需要的响应头。
func prepareSSE(c *gin.Context) {
	c.Header("Content-Type", "text/event-stream")
	c.Header("Cache-Control", "no-cache")
	c.Header("Connection", "keep-alive")
	c.Header("X-Accel-Buffering", "no")
}
