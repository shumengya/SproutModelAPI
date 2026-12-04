package handlers

import (
	"net/http"
	"sync"
	"time"

	"github.com/bestruirui/octopus/internal/model"
	"github.com/bestruirui/octopus/internal/op"
	"github.com/bestruirui/octopus/internal/server/middleware"
	"github.com/bestruirui/octopus/internal/server/resp"
	"github.com/bestruirui/octopus/internal/server/router"
	"github.com/bestruirui/octopus/internal/utils/sysinfo"
	"github.com/gin-gonic/gin"
)

var activityMaxRequestCount int64     // 最近 54 周每日请求量的最大值。
var activityMaxCalculatedAt time.Time // 最大值上次计算时间。
var activityMaxMu sync.Mutex          // 保护最大值及计算时间的并发更新。

type statsDailyResponse struct {
	MaxRequestCount int64              `json:"max_request_count"` // 最近 54 周每日请求量的最大值。
	Items           []model.StatsDaily `json:"items"`             // 每日原始统计数据。
}

func init() {
	router.NewGroupRouter("/api/v1/stats").
		Use(middleware.Auth()).
		AddRoute(
			router.NewRoute("/daily", http.MethodGet).
				Handle(getStatsDaily),
		).
		AddRoute(
			router.NewRoute("/hourly", http.MethodGet).
				Handle(getStatsHourly),
		).
		AddRoute(
			router.NewRoute("/total", http.MethodGet).
				Handle(getStatsTotal),
		).
		AddRoute(
			router.NewRoute("/apikey", http.MethodGet).
				Handle(getStatsAPIKey),
		).
		AddRoute(
			router.NewRoute("/hours", http.MethodGet).
				Handle(getStatsHours),
		).
		AddRoute(
			router.NewRoute("/models", http.MethodGet).
				Handle(getStatsModels),
		).
		AddRoute(
			router.NewRoute("/system", http.MethodGet).
				Handle(getStatsSystem),
		)
}

// statsRanges 是首页可选的统计区间, 键与前端的区间选项一致。
var statsRanges = map[string]time.Duration{
	"24h": 24 * time.Hour,
	"7d":  7 * 24 * time.Hour,
	"30d": 30 * 24 * time.Hour,
}

// getStatsHours 返回所选区间 (24h 或 7d) 内各小时的统计, 区间按整点对齐, 含当前小时。
func getStatsHours(c *gin.Context) {
	span, ok := statsRanges[c.Query("range")]
	if !ok || span > 7*24*time.Hour {
		resp.Error(c, http.StatusBadRequest, "range must be 24h or 7d")
		return
	}
	now := time.Now()
	current := time.Date(now.Year(), now.Month(), now.Day(), now.Hour(), 0, 0, 0, now.Location())
	since := current.Add(-span + time.Hour).Unix()
	hours, err := op.StatsHoursSince(c.Request.Context(), since)
	if err != nil {
		resp.Error(c, http.StatusInternalServerError, err.Error())
		return
	}
	resp.Success(c, hours)
}

// getStatsModels 返回所选区间内各模型的请求数, 供首页的模型占比图。
func getStatsModels(c *gin.Context) {
	span, ok := statsRanges[c.Query("range")]
	if !ok {
		resp.Error(c, http.StatusBadRequest, "range must be 24h, 7d or 30d")
		return
	}
	counts, err := op.RequestLogModelCounts(c.Request.Context(), time.Now().Add(-span))
	if err != nil {
		resp.Error(c, http.StatusInternalServerError, err.Error())
		return
	}
	resp.Success(c, counts)
}

// getStatsSystem 返回本进程的 CPU, 内存与协程数。
func getStatsSystem(c *gin.Context) {
	resp.Success(c, sysinfo.Collect())
}

func getStatsDaily(c *gin.Context) {
	now := time.Now()
	since := now.AddDate(0, 0, -(int(now.Weekday()) + 53*7)).Format("20060102")
	statsDaily, err := op.StatsGetDaily(c.Request.Context(), since)
	if err != nil {
		resp.Error(c, http.StatusInternalServerError, err.Error())
		return
	}

	activityMaxMu.Lock()
	if activityMaxCalculatedAt.IsZero() || now.Sub(activityMaxCalculatedAt) >= 24*time.Hour {
		maxRequestCount := int64(0)
		for _, daily := range statsDaily {
			requestCount := daily.RequestSuccess + daily.RequestFailed
			if requestCount > maxRequestCount {
				maxRequestCount = requestCount
			}
		}
		activityMaxRequestCount = maxRequestCount
		activityMaxCalculatedAt = now
	}
	maxRequestCount := activityMaxRequestCount
	activityMaxMu.Unlock()

	resp.Success(c, statsDailyResponse{
		MaxRequestCount: maxRequestCount,
		Items:           statsDaily,
	})
}

func getStatsHourly(c *gin.Context) {
	resp.Success(c, op.StatsHourlyGet())
}

func getStatsTotal(c *gin.Context) {
	resp.Success(c, op.StatsTotalGet())
}

func getStatsAPIKey(c *gin.Context) {
	resp.Success(c, op.StatsAPIKeyList())
}
