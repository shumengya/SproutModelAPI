package handlers

import (
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/bestruirui/octopus/internal/model"
	"github.com/bestruirui/octopus/internal/op"
	"github.com/bestruirui/octopus/internal/server/auth"
	"github.com/bestruirui/octopus/internal/server/middleware"
	"github.com/bestruirui/octopus/internal/server/resp"
	"github.com/bestruirui/octopus/internal/server/router"
	"github.com/gin-gonic/gin"
)

func init() {
	router.NewGroupRouter("/api/v1/apikey").
		Use(middleware.Auth()).
		Use(middleware.RequireJSON()).
		AddRoute(
			router.NewRoute("/create", http.MethodPost).
				Handle(createAPIKey),
		).
		AddRoute(
			router.NewRoute("/list", http.MethodGet).
				Handle(listAPIKey),
		).
		AddRoute(
			router.NewRoute("/update", http.MethodPost).
				Handle(updateAPIKey),
		).
		AddRoute(
			router.NewRoute("/delete/:id", http.MethodDelete).
				Handle(deleteAPIKey),
		).
		AddRoute(
			router.NewRoute("/usage", http.MethodGet).
				Handle(listAPIKeyUsage),
		).
		AddRoute(
			router.NewRoute("/daily", http.MethodGet).
				Handle(listAPIKeyDaily),
		)
	router.NewGroupRouter("/api/v1/apikey").
		Use(middleware.APIKeyAuth()).
		AddRoute(
			router.NewRoute("/stats", http.MethodGet).
				Handle(getStatsAPIKeyById),
		).
		AddRoute(
			router.NewRoute("/login", http.MethodGet).
				Handle(loginAPIKey),
		)
}

func createAPIKey(c *gin.Context) {
	var req model.APIKey
	if err := c.ShouldBindJSON(&req); err != nil {
		resp.Error(c, http.StatusBadRequest, resp.ErrInvalidJSON)
		return
	}
	if strings.TrimSpace(req.APIKey) == "" {
		req.APIKey = auth.GenerateAPIKey()
	}
	if _, err := op.GroupOfAPIKey(req.GroupID); err != nil {
		resp.Error(c, http.StatusBadRequest, err.Error())
		return
	}
	if err := op.APIKeyCreate(&req, c.Request.Context()); err != nil {
		resp.Error(c, http.StatusInternalServerError, err.Error())
		return
	}
	resp.Success(c, req)
}

func listAPIKey(c *gin.Context) {
	apiKeys, err := op.APIKeyList(c.Request.Context())
	if err != nil {
		resp.Error(c, http.StatusInternalServerError, err.Error())
		return
	}
	resp.Success(c, apiKeys)
}

func updateAPIKey(c *gin.Context) {
	var req model.APIKey
	if err := c.ShouldBindJSON(&req); err != nil {
		resp.Error(c, http.StatusBadRequest, resp.ErrInvalidJSON)
		return
	}
	if _, err := op.GroupOfAPIKey(req.GroupID); err != nil {
		resp.Error(c, http.StatusBadRequest, err.Error())
		return
	}
	if err := op.APIKeyUpdate(&req, c.Request.Context()); err != nil {
		resp.Error(c, http.StatusInternalServerError, err.Error())
		return
	}
	resp.Success(c, req)
}

func deleteAPIKey(c *gin.Context) {
	id := c.Param("id")
	idNum, err := strconv.Atoi(id)
	if err != nil {
		resp.Error(c, http.StatusBadRequest, resp.ErrInvalidParam)
		return
	}
	if err := op.APIKeyDelete(idNum, c.Request.Context()); err != nil {
		resp.Error(c, http.StatusInternalServerError, err.Error())
		return
	}
	resp.Success(c, nil)
}

func getStatsAPIKeyById(c *gin.Context) {
	id := c.GetInt("api_key_id")
	stats := op.StatsAPIKeyGet(id)
	info, err := op.APIKeyGet(id, c.Request.Context())
	if err != nil {
		resp.Error(c, http.StatusInternalServerError, err.Error())
		return
	}
	info.SupportedModels = apiKeyModels(info.GroupID, info.SupportedModels)
	resp.Success(c, map[string]any{
		"stats": stats,
		"info":  info,
	})
}

// apiKeyUsage 是密钥页上单个 API Key 的用量: 累计, 今天, 以及此刻的并发与最近 60 秒请求数。
type apiKeyUsage struct {
	APIKeyID int                `json:"api_key_id"`
	Stats    model.StatsAPIKey  `json:"stats"`
	Today    model.StatsMetrics `json:"today"`
	op.APIKeyRuntimeUsage
	op.APIKeyQuotaUsage
}

func listAPIKeyUsage(c *gin.Context) {
	apiKeys, err := op.APIKeyList(c.Request.Context())
	if err != nil {
		resp.Error(c, http.StatusInternalServerError, err.Error())
		return
	}
	today := op.APIKeyTodayStats()
	usages := make([]apiKeyUsage, 0, len(apiKeys))
	for _, apiKey := range apiKeys {
		usages = append(usages, apiKeyUsage{
			APIKeyID:           apiKey.ID,
			Stats:              op.StatsAPIKeyGet(apiKey.ID),
			Today:              today[apiKey.ID],
			APIKeyRuntimeUsage: op.APIKeyRuntimeOf(apiKey.ID),
			APIKeyQuotaUsage:   op.APIKeyQuotaOf(apiKey.ID),
		})
	}
	resp.Success(c, usages)
}

// listAPIKeyDaily 返回全部 API Key 近 30 天 (含今天) 的每日统计, 没有请求的日子不返回。
func listAPIKeyDaily(c *gin.Context) {
	since := time.Now().AddDate(0, 0, -29).Format("20060102")
	days, err := op.APIKeyDailySince(c.Request.Context(), since)
	if err != nil {
		resp.Error(c, http.StatusInternalServerError, err.Error())
		return
	}
	resp.Success(c, days)
}

func loginAPIKey(c *gin.Context) {
	resp.Success(c, nil)
}
