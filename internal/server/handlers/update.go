package handlers

import (
	"net/http"

	"github.com/bestruirui/octopus/internal/conf"
	"github.com/bestruirui/octopus/internal/server/middleware"
	"github.com/bestruirui/octopus/internal/server/resp"
	"github.com/bestruirui/octopus/internal/server/router"
	"github.com/gin-gonic/gin"
)

// 在线更新已关闭: 它从原项目 bestruirui/octopus 的 Release 下载并覆盖本程序, 会把魔改版换回原版; 升级改为手动部署。
func init() {
	router.NewGroupRouter("/api/v1/update").
		Use(middleware.Auth()).
		AddRoute(
			router.NewRoute("/now-version", http.MethodGet).
				Handle(getNowVersion),
		)
}

func getNowVersion(c *gin.Context) {
	resp.Success(c, conf.Version)
}
