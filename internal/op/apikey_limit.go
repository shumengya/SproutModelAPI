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
	LimitFiveHourCost APIKeyLimitReason = "API key has reached the 5-hour cost limit"
	LimitDailyCost    APIKeyLimitReason = "API key has reached the daily cost limit"
	LimitWeeklyCost   APIKeyLimitReason = "API key has reached the weekly cost limit"
	LimitMonthlyCost  APIKeyLimitReason = "API key has reached the monthly cost limit"
	LimitConcurrency  APIKeyLimitReason = "API key has reached the concurrency limit"
	LimitRPM          APIKeyLimitReason = "API key has reached the requests-per-minute limit"
)

// prune 去掉窗口外的请求时间, 调用方持锁。
func (r *apiKeyRuntime) prune(now int64) {
	cut := 0
	for cut < len(r.recent) && now-r.recent[cut] >= rpmWindow.Milliseconds() {
		cut++
	}
	r.recent = r.recent[cut:]
}

// APIKeyAcquire 按 5 小时/每日/每周/每月费用、并发与 RPM 限制检查一次转发请求; 放行时占用一个并发名额并记一次请求,
// 调用方须在请求结束后调用返回的 release。被拒时 retryAfter 给出限制解除前的秒数, 0 表示无法预估 (并发)。
// 未设置的限制不检查, 但并发与 RPM 照常计数, 供密钥页展示。
func APIKeyAcquire(key model.APIKey) (release func(), reason APIKeyLimitReason, retryAfter int64) {
	clock := time.Now()
	wait := func(resetAt int64) int64 { return max(resetAt-clock.Unix(), 1) }
	if key.FiveHourMaxCost > 0 {
		if cost, resetAt := fiveHourOf(key.ID, clock); cost >= key.FiveHourMaxCost {
			return nil, LimitFiveHourCost, wait(resetAt)
		}
	}
	// 每周与每月要查库里本期以前的日子, 没设这两项限制时不碰数据库。
	if key.DailyMaxCost > 0 || key.WeeklyMaxCost > 0 || key.MonthlyMaxCost > 0 {
		spent := apiKeyDaily.of(key.ID)
		today := spent.InputCost + spent.OutputCost
		dayStart, weekStart, monthStart := periodStarts(clock)
		if key.DailyMaxCost > 0 && today >= key.DailyMaxCost {
			return nil, LimitDailyCost, wait(dayStart.AddDate(0, 0, 1).Unix())
		}
		if key.WeeklyMaxCost > 0 || key.MonthlyMaxCost > 0 {
			pastWeek, pastMonth := pastPeriodCost(key.ID, clock)
			if key.WeeklyMaxCost > 0 && pastWeek+today >= key.WeeklyMaxCost {
				return nil, LimitWeeklyCost, wait(weekStart.AddDate(0, 0, 7).Unix())
			}
			if key.MonthlyMaxCost > 0 && pastMonth+today >= key.MonthlyMaxCost {
				return nil, LimitMonthlyCost, wait(monthStart.AddDate(0, 1, 0).Unix())
			}
		}
	}

	now := clock.UnixMilli()
	apiKeyRuntimesLock.Lock()
	defer apiKeyRuntimesLock.Unlock()
	runtime, ok := apiKeyRuntimes[key.ID]
	if !ok {
		runtime = &apiKeyRuntime{}
		apiKeyRuntimes[key.ID] = runtime
	}
	runtime.prune(now)
	if key.MaxConcurrency > 0 && runtime.inflight >= key.MaxConcurrency {
		return nil, LimitConcurrency, 0
	}
	if key.RPMLimit > 0 && len(runtime.recent) >= key.RPMLimit {
		// 等到第 len-RPMLimit+1 早的请求滑出窗口, 才空出一个名额。
		oldest := runtime.recent[len(runtime.recent)-key.RPMLimit]
		return nil, LimitRPM, max((oldest+rpmWindow.Milliseconds()-now+999)/1000, 1)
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
	}, "", 0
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
