package relay

import (
	"compress/gzip"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/bestruirui/octopus/internal/model"
	"github.com/bestruirui/octopus/internal/op"
	"github.com/charmbracelet/log"
)

// 日志持久化分两层: 摘要进数据库 (要筛选翻页, 且三种数据库都支持), 链路详情以 gzip JSON 存成
// data/logs/<日期>/<ID>.json.gz。详情不进数据库: 它按天大量增删, SQLite 删数据不缩文件, 也会把导出的备份撑大;
// 按天分目录后, 过期清理就是删整个日期目录。
const (
	logDir                = "data/logs"
	logSummaryRetention   = 30 * 24 * time.Hour // 摘要保留 30 天。
	logDetailRetention    = 3 * 24 * time.Hour  // 链路详情保留 3 天。
	logDetailMaxBytes     = 1 << 30             // 链路详情总量上限, 超出后从最旧的开始删, 防止上游反复重试把磁盘写满。
	logQueueSize          = 256                 // 待落盘请求的缓冲; 写满时丢弃并告警, 不能让落盘拖住转发。
	logCleanupInterval    = time.Hour
	logPersistTimeout     = 10 * time.Second
	bodyRefClientRequest  = "client_request"         // 上游请求体与客户端请求体相同, 只存一份。
	bodyRefUpstreamLatest = "last_upstream_response" // 回给客户端的正文与最后一轮上游响应相同, 只存一份。
)

// persistedTrace 是链路文件的内容: 链路记录加聚合后的最终响应体 (日志页"响应内容"一栏用)。
type persistedTrace struct {
	Trace        RequestTrace `json:"trace"`
	ResponseBody string       `json:"response_body"`
}

// persistJob 是一条待落盘的已结束请求。
type persistJob struct {
	state        RequestState
	trace        *traceRecorder
	responseBody string
}

var (
	logQueue    chan persistJob // 落盘队列, InitLogStore 之前为 nil, 此时不持久化 (如测试)。
	logWorkerWG sync.WaitGroup
	logFileMu   sync.Mutex // 串行化链路文件的写入与清理, 免得清理删到正在写的目录。
)

// InitLogStore 让进程内请求 ID 接续数据库里的最大 ID, 并启动落盘协程; 须在数据库就绪后, 接收请求前调用。
// ID 接续是因为链路文件与摘要都按 ID 寻址, 重启后从 1 重新编号会让新请求覆盖旧记录。
func InitLogStore() error {
	ctx, cancel := context.WithTimeout(context.Background(), logPersistTimeout)
	defer cancel()
	maxID, err := op.RequestLogMaxID(ctx)
	if err != nil {
		return fmt.Errorf("read max request log id: %w", err)
	}
	idSeq.Store(maxID)
	if err := os.MkdirAll(logDir, 0o755); err != nil {
		return fmt.Errorf("create log dir: %w", err)
	}

	logQueue = make(chan persistJob, logQueueSize)
	logWorkerWG.Add(1)
	go func() {
		defer logWorkerWG.Done()
		for job := range logQueue {
			persistRequest(job)
		}
	}()
	go func() {
		for {
			cleanupLogs()
			time.Sleep(logCleanupInterval)
		}
	}()
	return nil
}

// CloseLogStore 停止接收新的落盘任务并等队列写完; 关停时在 HTTP 服务关闭之后, 数据库关闭之前调用。
func CloseLogStore() error {
	mu.Lock()
	queue := logQueue
	logQueue = nil
	mu.Unlock()
	if queue == nil {
		return nil
	}
	close(queue)
	done := make(chan struct{})
	go func() {
		logWorkerWG.Wait()
		close(done)
	}()
	select {
	case <-done:
		return nil
	case <-time.After(logPersistTimeout):
		return errors.New("timed out flushing request logs")
	}
}

// enqueuePersistLocked 把已结束的请求放进落盘队列; 调用方必须持有 mu。
// 只做非阻塞投递: 落盘慢 (磁盘满, 数据库忙) 不能反过来拖住转发, 队列满时宁可丢一条日志。
func (r *RequestState) enqueuePersistLocked() {
	if logQueue == nil {
		return
	}
	job := persistJob{state: *r, trace: r.trace, responseBody: r.responseBody}
	select {
	case logQueue <- job:
	default:
		log.Warnf("request log queue full, dropping request %d", r.ID)
	}
}

// detailPath 返回请求链路文件的路径, 按请求开始时间的本地日期分目录。
func detailPath(id uint64, startedAt time.Time) string {
	return filepath.Join(logDir, startedAt.Local().Format("20060102"), strconv.FormatUint(id, 10)+".json.gz")
}

// persistRequest 写入一条请求的摘要与链路文件。先写文件再写摘要: 摘要能查到时, 链路文件必然已经在了。
func persistRequest(job persistJob) {
	ctx, cancel := context.WithTimeout(context.Background(), logPersistTimeout)
	defer cancel()

	detail := persistedTrace{Trace: job.trace.snapshot(), ResponseBody: job.responseBody}
	dedupeTrace(&detail.Trace)
	if err := writeDetail(detailPath(job.state.ID, job.state.StartedAt), detail); err != nil {
		log.Warnf("write trace of request %d: %v", job.state.ID, err)
	}

	overview, err := json.Marshal(job.state)
	if err != nil {
		log.Warnf("encode request %d: %v", job.state.ID, err)
		return
	}
	if err := op.RequestLogSave(ctx, &model.RequestLog{
		ID:        job.state.ID,
		StartedAt: job.state.StartedAt,
		Status:    string(job.state.Status),
		Model:     job.state.Model,
		APIKeyID:  job.state.apiKeyID,
		Overview:  string(overview),
	}); err != nil {
		log.Warnf("save request log %d: %v", job.state.ID, err)
	}
}

// dedupeTrace 去掉链路里与别处完全相同的正文, 只留引用: 同协议透传时上游请求体就是客户端请求体,
// 非流式透传时回给客户端的正文就是上游响应, 不去重会让每条记录的体积翻倍。读取时由 restoreTrace 还原。
func dedupeTrace(trace *RequestTrace) {
	for i := range trace.Rounds {
		request := &trace.Rounds[i].Request
		if request.Body != "" && request.Body == trace.ClientRequest.Body {
			request.Body, request.BodyRef = "", bodyRefClientRequest
		}
	}
	if n := len(trace.Rounds); n > 0 {
		upstream := trace.Rounds[n-1].Response.Body
		if trace.ClientResponse.Body != "" && trace.ClientResponse.Body == upstream {
			trace.ClientResponse.Body, trace.ClientResponse.BodyRef = "", bodyRefUpstreamLatest
		}
	}
}

// restoreTrace 把 dedupeTrace 留下的引用还原成正文, 前端拿到的链路与内存中的形状一致。
func restoreTrace(trace *RequestTrace) {
	for i := range trace.Rounds {
		request := &trace.Rounds[i].Request
		if request.BodyRef == bodyRefClientRequest {
			request.Body, request.BodyRef = trace.ClientRequest.Body, ""
		}
		// 曾有版本把未收到事件的轮次落盘成 null, 读出时补成空数组, 前端约定集合字段恒为数组。
		if trace.Rounds[i].EventTypes == nil {
			trace.Rounds[i].EventTypes = []string{}
		}
	}
	if n := len(trace.Rounds); n > 0 && trace.ClientResponse.BodyRef == bodyRefUpstreamLatest {
		trace.ClientResponse.Body, trace.ClientResponse.BodyRef = trace.Rounds[n-1].Response.Body, ""
	}
}

// writeDetail 把链路写成 gzip JSON; 先写临时文件再改名, 中途崩溃不会留下读不出的半截文件。
func writeDetail(path string, detail persistedTrace) error {
	logFileMu.Lock()
	defer logFileMu.Unlock()

	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	tmp := path + ".tmp"
	file, err := os.Create(tmp)
	if err != nil {
		return err
	}
	zw := gzip.NewWriter(file)
	encodeErr := json.NewEncoder(zw).Encode(detail)
	closeErr := errors.Join(zw.Close(), file.Close())
	if err := errors.Join(encodeErr, closeErr); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	return os.Rename(tmp, path)
}

// readDetail 读取已落盘请求的链路文件。
func readDetail(id uint64) (persistedTrace, error) {
	ctx, cancel := context.WithTimeout(context.Background(), logPersistTimeout)
	defer cancel()
	startedAt, err := op.RequestLogStartedAt(ctx, id)
	if err != nil {
		return persistedTrace{}, err
	}
	file, err := os.Open(detailPath(id, startedAt))
	if err != nil {
		return persistedTrace{}, err
	}
	defer file.Close()
	zr, err := gzip.NewReader(file)
	if err != nil {
		return persistedTrace{}, err
	}
	defer zr.Close()
	var detail persistedTrace
	if err := json.NewDecoder(zr).Decode(&detail); err != nil {
		return persistedTrace{}, err
	}
	restoreTrace(&detail.Trace)
	return detail, nil
}

// History 按 ID 倒序返回 beforeID 之前的至多 limit 条已落盘请求摘要, 形状与状态流消息一致。
func History(ctx context.Context, beforeID uint64, limit int) ([]json.RawMessage, error) {
	logs, err := op.RequestLogList(ctx, beforeID, limit)
	if err != nil {
		return nil, err
	}
	out := make([]json.RawMessage, 0, len(logs))
	for _, item := range logs {
		out = append(out, json.RawMessage(item.Overview))
	}
	return out, nil
}

// cleanupLogs 删除过期摘要与过期链路目录, 链路总量仍超上限时再从最旧的文件删起。
func cleanupLogs() {
	ctx, cancel := context.WithTimeout(context.Background(), logPersistTimeout)
	defer cancel()
	if n, err := op.RequestLogDeleteBefore(ctx, time.Now().Add(-logSummaryRetention)); err != nil {
		log.Warnf("cleanup request logs: %v", err)
	} else if n > 0 {
		log.Infof("removed %d request logs older than %s", n, logSummaryRetention)
	}

	logFileMu.Lock()
	defer logFileMu.Unlock()

	days, err := os.ReadDir(logDir)
	if err != nil {
		log.Warnf("read log dir: %v", err)
		return
	}
	cutoff := time.Now().Add(-logDetailRetention).Local().Format("20060102")
	type detailFile struct {
		path string
		size int64
		mod  time.Time
	}
	files := make([]detailFile, 0)
	var total int64
	for _, day := range days {
		// 只认 8 位日期目录, 其余一概不碰, 免得误删放在 data/logs 下的别的东西。
		if !day.IsDir() || len(day.Name()) != 8 || strings.Trim(day.Name(), "0123456789") != "" {
			continue
		}
		dir := filepath.Join(logDir, day.Name())
		if day.Name() < cutoff {
			if err := os.RemoveAll(dir); err != nil {
				log.Warnf("remove expired trace dir %s: %v", dir, err)
			}
			continue
		}
		entries, err := os.ReadDir(dir)
		if err != nil {
			continue
		}
		for _, entry := range entries {
			info, err := entry.Info()
			if err != nil || entry.IsDir() {
				continue
			}
			files = append(files, detailFile{path: filepath.Join(dir, entry.Name()), size: info.Size(), mod: info.ModTime()})
			total += info.Size()
		}
	}
	if total <= logDetailMaxBytes {
		return
	}
	sort.Slice(files, func(i, j int) bool { return files[i].mod.Before(files[j].mod) })
	removed := 0
	for _, file := range files {
		if total <= logDetailMaxBytes {
			break
		}
		if err := os.Remove(file.path); err == nil {
			total -= file.size
			removed++
		}
	}
	log.Warnf("trace files exceeded %d MB, removed %d oldest", logDetailMaxBytes>>20, removed)
}

// clearPersisted 删除全部已落盘的摘要与链路文件, 供日志页清空历史。
func clearPersisted() error {
	ctx, cancel := context.WithTimeout(context.Background(), logPersistTimeout)
	defer cancel()
	if err := op.RequestLogClear(ctx); err != nil {
		return err
	}
	logFileMu.Lock()
	defer logFileMu.Unlock()
	days, err := os.ReadDir(logDir)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		return err
	}
	var errs []error
	for _, day := range days {
		if day.IsDir() && len(day.Name()) == 8 && strings.Trim(day.Name(), "0123456789") == "" {
			errs = append(errs, os.RemoveAll(filepath.Join(logDir, day.Name())))
		}
	}
	return errors.Join(errs...)
}
