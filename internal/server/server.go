package server

import (
	"errors"
	"fmt"
	"net"
	"net/http"
	"strconv"
	"strings"

	"github.com/bestruirui/octopus/internal/conf"
	_ "github.com/bestruirui/octopus/internal/server/handlers"
	"github.com/bestruirui/octopus/internal/server/middleware"
	"github.com/bestruirui/octopus/internal/server/resp"
	"github.com/bestruirui/octopus/internal/server/router"
	"github.com/bestruirui/octopus/static"
	"github.com/charmbracelet/log"
	"github.com/gin-gonic/gin"
)

var httpSrvs []*http.Server // 每个监听地址一个服务实例, 共用同一个路由。

func Start() error {
	if conf.IsDebug() {
		gin.SetMode(gin.DebugMode)
	} else {
		gin.SetMode(gin.ReleaseMode)
	}

	r := gin.New()
	r.Use(gin.CustomRecovery(func(c *gin.Context, _ any) {
		resp.Error(c, http.StatusInternalServerError, resp.ErrInternalServer)
		c.Abort()
	}))

	if conf.IsDebug() {
		r.Use(middleware.Logger())
	}
	r.Use(middleware.Cors())
	r.Use(middleware.StaticEmbed("/", static.StaticFS))

	if err := router.RegisterAll(r); err != nil {
		return err
	}

	// server.host 可用逗号分隔多个地址, 如 "127.0.0.1,10.0.0.2": 只在本机与内网网卡上监听, 不暴露到公网网卡。
	// 先同步建立全部监听再开始服务: 任一地址绑定失败 (端口被占, 内网网卡尚未就绪) 即整体启动失败,
	// 交给进程管理器重启, 而不是带着残缺的监听空转。
	listeners := make([]net.Listener, 0)
	for _, host := range strings.Split(conf.AppConfig.Server.Host, ",") {
		host = strings.TrimSpace(host)
		addr := net.JoinHostPort(host, strconv.Itoa(conf.AppConfig.Server.Port))
		listener, err := net.Listen("tcp", addr)
		if err != nil {
			for _, opened := range listeners {
				_ = opened.Close()
			}
			return fmt.Errorf("listen on %s: %w", addr, err)
		}
		listeners = append(listeners, listener)
	}
	for _, listener := range listeners {
		srv := &http.Server{Handler: r}
		httpSrvs = append(httpSrvs, srv)
		log.Infof("listening on %s", listener.Addr())
		go func() {
			if err := srv.Serve(listener); err != nil && err != http.ErrServerClosed {
				log.Errorf("http server on %s stopped: %v", listener.Addr(), err)
			}
		}()
	}
	return nil
}

func Close() error {
	var errs []error
	for _, srv := range httpSrvs {
		errs = append(errs, srv.Close())
	}
	return errors.Join(errs...)
}
