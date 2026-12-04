package handlers

import (
	"net/http"

	"github.com/bestruirui/octopus/internal/model"
	"github.com/bestruirui/octopus/internal/op"
	"github.com/bestruirui/octopus/internal/server/middleware"
	"github.com/bestruirui/octopus/internal/server/resp"
	"github.com/bestruirui/octopus/internal/server/router"
	"github.com/gin-gonic/gin"
)

// GET /v1/usage 让持有者用密钥本身查询它的额度与用量, 路径与 OpenCode Go 等订阅服务的用量查询接口一致。
// 只挂 APIKeyAuth、不挂 APIKeyLimit: 周期额度用尽时仍能查到何时重置, 查询也不占并发、不计入 RPM。
func init() {
	router.NewGroupRouter("/v1").
		Use(middleware.APIKeyAuth()).
		AddRoute(
			router.NewRoute("/usage", http.MethodGet).
				Handle(getOwnAPIKey),
		)
}

// quotaStatus 是一项费用额度此刻的状态, 金额单位美元。Limit 为 nil 表示不限, 此时 Remaining 与 Percent 也为 nil;
// ResetAt 为 Unix 秒, 0 表示周期尚未开始 (从首次请求起算) 或该额度不重置。
type quotaStatus struct {
	Limit     *float64 `json:"limit"`
	Used      float64  `json:"used"`
	Remaining *float64 `json:"remaining"`
	Percent   *float64 `json:"percent"` // 已用百分比 0~100; 最后一个请求可能超出上限一点, 封顶为 100。
	ResetAt   int64    `json:"reset_at"`
}

func newQuotaStatus(limit, used float64, resetAt int64) quotaStatus {
	status := quotaStatus{Used: used, ResetAt: resetAt}
	if limit > 0 {
		remaining := max(limit-used, 0)
		percent := min(used/limit*100, 100)
		status.Limit, status.Remaining, status.Percent = &limit, &remaining, &percent
	}
	return status
}

// rateStatus 是一项频率限制此刻的状态; Limit 为 nil 表示不限。
type rateStatus struct {
	Limit   *int `json:"limit"`
	Current int  `json:"current"`
}

func newRateStatus(limit, current int) rateStatus {
	status := rateStatus{Current: current}
	if limit > 0 {
		status.Limit = &limit
	}
	return status
}

type usageSummary struct {
	Requests       int64   `json:"requests"`
	FailedRequests int64   `json:"failed_requests"`
	InputTokens    int64   `json:"input_tokens"`
	OutputTokens   int64   `json:"output_tokens"`
	Cost           float64 `json:"cost"`
}

func summarize(m model.StatsMetrics) usageSummary {
	return usageSummary{
		Requests:       m.RequestSuccess + m.RequestFailed,
		FailedRequests: m.RequestFailed,
		InputTokens:    m.InputToken,
		OutputTokens:   m.OutputToken,
		Cost:           m.InputCost + m.OutputCost,
	}
}

type ownAPIKey struct {
	Name        string   `json:"name"`
	Key         string   `json:"key"`       // 只露出头尾。
	ExpireAt    int64    `json:"expire_at"` // Unix 秒, 0 表示永不过期。
	Models      []string `json:"models"`
	FirstUsedAt int64    `json:"first_used_at"` // 每日、每周、每月周期的起算时刻, 0 表示尚未使用。
	LastUsedAt  int64    `json:"last_used_at"`
	Currency    string   `json:"currency"`
	Quota       struct {
		FiveHour quotaStatus `json:"five_hour"`
		Daily    quotaStatus `json:"daily"`
		Weekly   quotaStatus `json:"weekly"`
		Monthly  quotaStatus `json:"monthly"`
		Total    quotaStatus `json:"total"`
	} `json:"quota"`
	RateLimit struct {
		Concurrency rateStatus `json:"concurrency"`
		RPM         rateStatus `json:"rpm"`
	} `json:"rate_limit"`
	Usage struct {
		Today usageSummary `json:"today"` // 服务器本地自然日。
		Total usageSummary `json:"total"`
	} `json:"usage"`
}

func getOwnAPIKey(c *gin.Context) {
	id := c.GetInt("api_key_id")
	apiKey, err := op.APIKeyGet(id, c.Request.Context())
	if err != nil {
		resp.Error(c, http.StatusInternalServerError, err.Error())
		return
	}
	stats := op.StatsAPIKeyGet(id)
	quota := op.APIKeyQuotaOf(id)
	runtime := op.APIKeyRuntimeOf(id)
	today := op.APIKeyTodayStats()[id]

	key := apiKey.APIKey
	if len(key) > 14 {
		key = key[:7] + "..." + key[len(key)-4:]
	}
	out := ownAPIKey{
		Name:        apiKey.Name,
		Key:         key,
		ExpireAt:    apiKey.ExpireAt,
		Models:      apiKeyModels(apiKey.GroupID, apiKey.SupportedModels),
		FirstUsedAt: stats.QuotaAnchor,
		LastUsedAt:  stats.LastUsedAt,
		Currency:    "USD",
	}
	out.Quota.FiveHour = newQuotaStatus(apiKey.FiveHourMaxCost, quota.FiveHourCost, quota.FiveHourResetAt)
	out.Quota.Daily = newQuotaStatus(apiKey.DailyMaxCost, quota.DayCost, quota.DayResetAt)
	out.Quota.Weekly = newQuotaStatus(apiKey.WeeklyMaxCost, quota.WeekCost, quota.WeekResetAt)
	out.Quota.Monthly = newQuotaStatus(apiKey.MonthlyMaxCost, quota.MonthCost, quota.MonthResetAt)
	out.Quota.Total = newQuotaStatus(apiKey.MaxCost, stats.InputCost+stats.OutputCost, 0)
	out.RateLimit.Concurrency = newRateStatus(apiKey.MaxConcurrency, runtime.Inflight)
	out.RateLimit.RPM = newRateStatus(apiKey.RPMLimit, runtime.RPM)
	out.Usage.Today = summarize(today)
	out.Usage.Total = summarize(stats.StatsMetrics)
	c.JSON(http.StatusOK, out)
}
