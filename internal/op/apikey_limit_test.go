package op

import (
	"testing"
	"time"

	"github.com/bestruirui/octopus/internal/model"
)

func TestAPIKeyAcquireConcurrency(t *testing.T) {
	key := model.APIKey{ID: 9001, MaxConcurrency: 2}
	defer apiKeyRuntimeDel(key.ID)

	first, reason, _ := APIKeyAcquire(key)
	if reason != "" {
		t.Fatalf("first request rejected: %s", reason)
	}
	second, reason, _ := APIKeyAcquire(key)
	if reason != "" {
		t.Fatalf("second request rejected: %s", reason)
	}
	if _, reason, _ := APIKeyAcquire(key); reason != LimitConcurrency {
		t.Fatalf("third request: got %q, want concurrency limit", reason)
	}
	first()
	first() // 重复释放不能多还名额。
	if got := APIKeyRuntimeOf(key.ID).Inflight; got != 1 {
		t.Fatalf("inflight after one release: got %d, want 1", got)
	}
	if _, reason, _ := APIKeyAcquire(key); reason != "" {
		t.Fatalf("request after release rejected: %s", reason)
	}
	second()
}

func TestAPIKeyAcquireRPM(t *testing.T) {
	key := model.APIKey{ID: 9002, RPMLimit: 3}
	defer apiKeyRuntimeDel(key.ID)

	for i := 0; i < 3; i++ {
		release, reason, _ := APIKeyAcquire(key)
		if reason != "" {
			t.Fatalf("request %d rejected: %s", i, reason)
		}
		release()
	}
	// 已结束的请求仍计入最近 60 秒的次数, 要等最早一次滑出窗口。
	if _, reason, retry := APIKeyAcquire(key); reason != LimitRPM || retry < 59 || retry > 60 {
		t.Fatalf("fourth request: got %q retry %d, want rpm limit with ~60s retry", reason, retry)
	}
	if got := APIKeyRuntimeOf(key.ID); got.RPM != 3 || got.Inflight != 0 {
		t.Fatalf("runtime usage: got %+v, want rpm 3 inflight 0", got)
	}

	// 窗口外的请求不再计数。
	apiKeyRuntimesLock.Lock()
	for i := range apiKeyRuntimes[key.ID].recent {
		apiKeyRuntimes[key.ID].recent[i] -= rpmWindow.Milliseconds()
	}
	apiKeyRuntimesLock.Unlock()
	if _, reason, _ := APIKeyAcquire(key); reason != "" {
		t.Fatalf("request after window rejected: %s", reason)
	}
}

func TestAPIKeyAcquireDailyCost(t *testing.T) {
	key := model.APIKey{ID: 9004, DailyMaxCost: 0.5}
	defer apiKeyRuntimeDel(key.ID)
	defer statsAPIKeyCache.Del(key.ID)

	if _, reason, _ := APIKeyAcquire(key); reason != "" {
		t.Fatalf("request before spending rejected: %s", reason)
	}
	apiKeyRuntimeDel(key.ID)
	// 首次请求在 30 小时前, 每日周期在 6 小时前滚到第二个, 约 18 小时后重置; 第一个周期的花费不计入。
	now := time.Now()
	stats := model.StatsAPIKey{APIKeyID: key.ID}
	addQuotaCost(&stats, 0.4, now.Add(-30*time.Hour))
	addQuotaCost(&stats, 0.5, now.Add(-time.Hour))
	statsAPIKeyCache.Set(key.ID, stats)
	_, reason, retry := APIKeyAcquire(key)
	if reason != LimitDailyCost {
		t.Fatalf("request after spending 0.5: got %q, want daily cost limit", reason)
	}
	if retry < 18*3600-100 || retry > 18*3600 {
		t.Fatalf("retry after: got %d, want about %d", retry, 18*3600)
	}
	if got := apiKeyQuotaAt(key.ID, now).WeekCost; got != 0.9 {
		t.Fatalf("week cost: got %v, want 0.9", got)
	}
}

func TestAPIKeyAcquireUnlimitedStillCounts(t *testing.T) {
	key := model.APIKey{ID: 9003}
	defer apiKeyRuntimeDel(key.ID)
	release, reason, _ := APIKeyAcquire(key)
	if reason != "" {
		t.Fatalf("unlimited key rejected: %s", reason)
	}
	if got := APIKeyRuntimeOf(key.ID); got.Inflight != 1 || got.RPM != 1 {
		t.Fatalf("runtime usage: got %+v, want inflight 1 rpm 1", got)
	}
	release()
}

func TestAPIKeyAcquireFiveHourWindow(t *testing.T) {
	key := model.APIKey{ID: 9005, FiveHourMaxCost: 1}
	defer apiKeyRuntimeDel(key.ID)
	defer statsAPIKeyCache.Del(key.ID)

	now := time.Now()
	stats := model.StatsAPIKey{APIKeyID: key.ID}
	addQuotaCost(&stats, 0.6, now.Add(-4*time.Hour))
	addQuotaCost(&stats, 0.5, now.Add(-time.Hour))
	statsAPIKeyCache.Set(key.ID, stats)
	_, reason, retry := APIKeyAcquire(key)
	if reason != LimitFiveHourCost {
		t.Fatalf("got %q, want 5-hour limit", reason)
	}
	// 窗口自 4 小时前开启, 约 1 小时后重置。
	if retry < 3500 || retry > 3600 {
		t.Fatalf("retry after: got %d, want about 3600", retry)
	}

	// 窗口结束后的第一笔费用开新窗口, 之前的金额清零。
	addQuotaCost(&stats, 0.2, now.Add(2*time.Hour))
	if stats.FiveHourCost != 0.2 || stats.FiveHourStart != now.Add(2*time.Hour).Unix() {
		t.Fatalf("new window: got cost %v start %d", stats.FiveHourCost, stats.FiveHourStart)
	}
}

func TestCycleOf(t *testing.T) {
	loc := time.FixedZone("UTC+8", 8*3600)
	at := func(month time.Month, day, hour int) time.Time {
		return time.Date(2026, month, day, hour, 0, 0, 0, loc)
	}
	anchor := at(1, 31, 14).Unix()
	cases := []struct {
		period     quotaPeriod
		now        time.Time
		start, end time.Time
	}{
		{periodDay, at(1, 31, 14), at(1, 31, 14), at(2, 1, 14)},
		{periodDay, at(2, 3, 13), at(2, 2, 14), at(2, 3, 14)},
		{periodWeek, at(2, 10, 9), at(2, 7, 14), at(2, 14, 14)},
		// 1 月 31 日起算, 2 月没有 31 日, 取 2 月 28 日; 3 月回到 31 日。
		{periodMonth, at(2, 20, 0), at(1, 31, 14), at(2, 28, 14)},
		{periodMonth, at(2, 28, 14), at(2, 28, 14), at(3, 31, 14)},
		{periodMonth, at(3, 31, 13), at(2, 28, 14), at(3, 31, 14)},
		{periodMonth, at(12, 31, 15), at(12, 31, 14), time.Date(2027, 1, 31, 14, 0, 0, 0, loc)},
	}
	for _, c := range cases {
		start, end := cycleOf(c.period, anchor, c.now)
		if start != c.start.Unix() || end != c.end.Unix() {
			t.Errorf("period %d at %s: got %s ~ %s, want %s ~ %s", c.period, c.now.Format("01-02 15:04"),
				time.Unix(start, 0).In(loc).Format("01-02 15:04"), time.Unix(end, 0).In(loc).Format("01-02 15:04"),
				c.start.Format("01-02 15:04"), c.end.Format("01-02 15:04"))
		}
	}
}

func TestAPIKeyResetQuota(t *testing.T) {
	const id = 9006
	defer statsAPIKeyCache.Del(id)
	defer func() {
		statsAPIKeyCacheNeedUpdateLock.Lock()
		delete(statsAPIKeyCacheNeedUpdate, id)
		statsAPIKeyCacheNeedUpdateLock.Unlock()
	}()

	now := time.Now()
	first := now.Add(-50 * time.Hour)
	stats := model.StatsAPIKey{APIKeyID: id, StatsMetrics: model.StatsMetrics{InputCost: 2}}
	addQuotaCost(&stats, 1, first)
	addQuotaCost(&stats, 1, now.Add(-time.Hour))
	statsAPIKeyCache.Set(id, stats)

	// 清零每日: 连带 5 小时, 每周与每月保持原锚点和已用金额。
	if err := APIKeyResetQuota(id, QuotaScopeDaily); err != nil {
		t.Fatal(err)
	}
	got := apiKeyQuotaAt(id, now)
	if got.FiveHourCost != 0 || got.FiveHourResetAt != 0 || got.DayCost != 0 || got.DayResetAt != 0 {
		t.Fatalf("after daily reset: %+v", got)
	}
	if got.WeekCost != 2 || got.MonthCost != 2 || got.TotalCost != 2 {
		t.Fatalf("week/month/total should keep: %+v", got)
	}

	// 清零后的第一个请求重新开启每日周期, 每周仍按首次请求起算。
	stats, _ = statsAPIKeyCache.Get(id)
	addQuotaCost(&stats, 0.5, now)
	statsAPIKeyCache.Set(id, stats)
	if stats.DayCycle.Anchor != now.Unix() || stats.WeekCycle.Anchor != first.Unix() {
		t.Fatalf("anchors: day %d week %d", stats.DayCycle.Anchor, stats.WeekCycle.Anchor)
	}
	if got := apiKeyQuotaAt(id, now); got.DayResetAt != now.Add(24*time.Hour).Unix() || got.WeekCost != 2.5 {
		t.Fatalf("after next request: %+v", got)
	}

	// 全部清零: 四种周期回到未开始, 累计额度从此刻起算, 累计统计不变。
	if err := APIKeyResetQuota(id, QuotaScopeAll); err != nil {
		t.Fatal(err)
	}
	got = apiKeyQuotaAt(id, now)
	if got != (APIKeyQuotaUsage{}) {
		t.Fatalf("after full reset: %+v", got)
	}
	if stats, _ := statsAPIKeyCache.Get(id); stats.InputCost != 2 {
		t.Fatalf("total stats changed: %v", stats.InputCost)
	}
	if err := APIKeyResetQuota(id, "yearly"); err == nil {
		t.Fatal("unknown scope accepted")
	}
}
