package op

import (
	"sync"
	"time"

	"github.com/bestruirui/octopus/internal/model"
)

// apiKeyRuntime 是单个 API Key 的运行时用量, 只在内存里, 重启归零。
type apiKeyRuntime struct {
	inflight int     // 进行中的请求数。
	recent   []int64 // 最近 60 秒内开始的请求时间 (Unix 毫秒), 按先后排列。
}

var apiKeyRuntimes = make(map[int]*apiKeyRuntime)
var apiKeyRuntimesLock sync.Mutex

const rpmWindow = time.Minute

// APIKeyLimitReason 说明请求为何被限流, 空串表示放行。
type APIKeyLimitReason string

const (
	LimitDailyCost   APIKeyLimitReason = "API key has reached the daily cost limit"
	LimitConcurrency APIKeyLimitReason = "API key has reached the concurrency limit"
	LimitRPM         APIKeyLimitReason = "API key has reached the requests-per-minute limit"
)

// prune 去掉窗口外的请求时间, 调用方持锁。
func (r *apiKeyRuntime) prune(now int64) {
	cut := 0
	for cut < len(r.recent) && now-r.recent[cut] >= rpmWindow.Milliseconds() {
		cut++
	}
	r.recent = r.recent[cut:]
}

// APIKeyAcquire 按每日费用、并发与 RPM 限制检查一次转发请求; 放行时占用一个并发名额并记一次请求,
// 调用方须在请求结束后调用返回的 release。未设置的限制不检查, 但并发与 RPM 照常计数, 供密钥页展示。
func APIKeyAcquire(key model.APIKey) (release func(), reason APIKeyLimitReason) {
	if key.DailyMaxCost > 0 {
		spent := apiKeyDaily.of(key.ID)
		if spent.InputCost+spent.OutputCost >= key.DailyMaxCost {
			return nil, LimitDailyCost
		}
	}

	now := time.Now().UnixMilli()
	apiKeyRuntimesLock.Lock()
	defer apiKeyRuntimesLock.Unlock()
	runtime, ok := apiKeyRuntimes[key.ID]
	if !ok {
		runtime = &apiKeyRuntime{}
		apiKeyRuntimes[key.ID] = runtime
	}
	runtime.prune(now)
	if key.MaxConcurrency > 0 && runtime.inflight >= key.MaxConcurrency {
		return nil, LimitConcurrency
	}
	if key.RPMLimit > 0 && len(runtime.recent) >= key.RPMLimit {
		return nil, LimitRPM
	}
	runtime.inflight++
	runtime.recent = append(runtime.recent, now)

	var once sync.Once
	return func() {
		once.Do(func() {
			apiKeyRuntimesLock.Lock()
			runtime.inflight--
			apiKeyRuntimesLock.Unlock()
		})
	}, ""
}

// APIKeyRuntimeUsage 是单个 API Key 此刻的并发数与最近 60 秒的请求数。
type APIKeyRuntimeUsage struct {
	Inflight int `json:"inflight"`
	RPM      int `json:"rpm"`
}

// APIKeyRuntimeOf 返回指定 API Key 此刻的运行时用量。
func APIKeyRuntimeOf(id int) APIKeyRuntimeUsage {
	apiKeyRuntimesLock.Lock()
	defer apiKeyRuntimesLock.Unlock()
	runtime, ok := apiKeyRuntimes[id]
	if !ok {
		return APIKeyRuntimeUsage{}
	}
	runtime.prune(time.Now().UnixMilli())
	return APIKeyRuntimeUsage{Inflight: runtime.inflight, RPM: len(runtime.recent)}
}

// apiKeyRuntimeDel 在删除 API Key 时丢掉其运行时用量; 仍在进行的请求结束时只改到已脱离表的对象。
func apiKeyRuntimeDel(id int) {
	apiKeyRuntimesLock.Lock()
	delete(apiKeyRuntimes, id)
	apiKeyRuntimesLock.Unlock()
}
