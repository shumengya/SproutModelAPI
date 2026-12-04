package middleware

import (
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/bestruirui/octopus/internal/op"
	"github.com/bestruirui/octopus/internal/server/auth"
	"github.com/bestruirui/octopus/internal/server/resp"
	"github.com/gin-gonic/gin"
)

func Auth() gin.HandlerFunc {
	return func(c *gin.Context) {
		token, err := c.Cookie("auth")
		if err != nil || token == "" {
			resp.Error(c, http.StatusUnauthorized, resp.ErrUnauthorized)
			c.Abort()
			return
		}
		if !auth.VerifyJWTToken(token) {
			c.SetCookie("auth", "", -1, "/", "", false, false)
			resp.Error(c, http.StatusUnauthorized, resp.ErrUnauthorized)
			c.Abort()
			return
		}
		c.Next()
	}
}

func APIKeyAuth() gin.HandlerFunc {
	return func(c *gin.Context) {
		var apiKey string

		// Gemini 客户端用 x-goog-api-key 头或 ?key= 查询参数传凭据, 其余协议用 x-api-key 或 Bearer。
		if key := c.Request.Header.Get("x-api-key"); key != "" {
			apiKey = key
		} else if key := c.Request.Header.Get("x-goog-api-key"); key != "" {
			apiKey = key
		} else if authorization := c.Request.Header.Get("Authorization"); authorization != "" {
			apiKey = strings.TrimPrefix(authorization, "Bearer ")
		} else if key := c.Query("key"); key != "" {
			apiKey = key
		}

		if apiKey == "" {
			resp.Error(c, http.StatusUnauthorized, resp.ErrUnauthorized)
			c.Abort()
			return
		}

		apiKeyObj, err := op.APIKeyGetByAPIKey(apiKey, c.Request.Context())
		if err != nil {
			resp.Error(c, http.StatusUnauthorized, resp.ErrUnauthorized)
			c.Abort()
			return
		}
		if !apiKeyObj.Enabled {
			resp.Error(c, http.StatusUnauthorized, "API key is disabled")
			c.Abort()
			return
		}
		if apiKeyObj.ExpireAt > 0 && apiKeyObj.ExpireAt < time.Now().Unix() {
			resp.Error(c, http.StatusUnauthorized, "API key has expired")
			c.Abort()
			return
		}
		statsAPIKey := op.StatsAPIKeyGet(apiKeyObj.ID)
		if apiKeyObj.MaxCost > 0 && apiKeyObj.MaxCost < statsAPIKey.StatsMetrics.OutputCost+statsAPIKey.StatsMetrics.InputCost {
			resp.Error(c, http.StatusUnauthorized, "API key has reached the max cost")
			c.Abort()
			return
		}
		c.Set("supported_models", apiKeyObj.SupportedModels)
		c.Set("api_key_id", apiKeyObj.ID)
		c.Set("api_key_group_id", apiKeyObj.GroupID)
		c.Next()
	}
}

// APIKeyLimit 在转发入口按 API Key 的每日费用、并发与每分钟请求数限制放行, 须挂在 APIKeyAuth 之后。
// 只用于转发路由: 模型列表与 Key 自助面板不占并发, 也不计入 RPM。
func APIKeyLimit() gin.HandlerFunc {
	return func(c *gin.Context) {
		apiKey, err := op.APIKeyGet(c.GetInt("api_key_id"), c.Request.Context())
		if err != nil {
			resp.Error(c, http.StatusUnauthorized, resp.ErrUnauthorized)
			c.Abort()
			return
		}
		release, reason, retryAfter := op.APIKeyAcquire(apiKey)
		if reason != "" {
			if retryAfter > 0 {
				c.Header("Retry-After", strconv.FormatInt(retryAfter, 10))
			}
			// 先读完请求体再回错误: 带 Connection: close 的客户端已把请求体发出, 服务端不读就关连接,
			// 操作系统会回 RST, 客户端收不到这个 429, 只看到连接被重置, 也就不会按限流退避重试。
			_, _ = io.Copy(io.Discard, io.LimitReader(c.Request.Body, 8<<20))
			resp.Error(c, http.StatusTooManyRequests, string(reason))
			c.Abort()
			return
		}
		// 流式响应在处理函数内写完才返回, 并发名额覆盖整个响应过程。
		defer release()
		c.Next()
	}
}
