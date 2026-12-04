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
	defer apiKeyDaily.remove(key.ID)

	if _, reason, _ := APIKeyAcquire(key); reason != "" {
		t.Fatalf("request before spending rejected: %s", reason)
	}
	apiKeyRuntimeDel(key.ID)
	apiKeyDaily.add(key.ID, model.StatsMetrics{InputCost: 0.3, OutputCost: 0.2})
	if _, reason, _ := APIKeyAcquire(key); reason != LimitDailyCost {
		t.Fatalf("request after spending 0.5: got %q, want daily cost limit", reason)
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
	addFiveHourCost(&stats, 0.6, now.Add(-4*time.Hour))
	addFiveHourCost(&stats, 0.5, now.Add(-time.Hour))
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
	addFiveHourCost(&stats, 0.2, now.Add(2*time.Hour))
	if stats.FiveHourCost != 0.2 || stats.FiveHourStart != now.Add(2*time.Hour).Unix() {
		t.Fatalf("new window: got cost %v start %d", stats.FiveHourCost, stats.FiveHourStart)
	}
}

func TestPeriodStarts(t *testing.T) {
	loc := time.FixedZone("UTC+8", 8*3600)
	// 2026-12-06 是周日, 所在周的周一是 11-30, 跨了月。
	day, week, month := periodStarts(time.Date(2026, 12, 6, 23, 30, 0, 0, loc))
	if got := day.Format("2006-01-02 15:04"); got != "2026-12-06 00:00" {
		t.Fatalf("day start: %s", got)
	}
	if got := week.Format("2006-01-02"); got != "2026-11-30" {
		t.Fatalf("week start: %s", got)
	}
	if got := month.Format("2006-01-02"); got != "2026-12-01" {
		t.Fatalf("month start: %s", got)
	}
	_, week, _ = periodStarts(time.Date(2026, 11, 30, 0, 0, 0, 0, loc))
	if got := week.Format("2006-01-02"); got != "2026-11-30" {
		t.Fatalf("week start on monday: %s", got)
	}
}
