package op

import (
	"testing"

	"github.com/bestruirui/octopus/internal/model"
)

func TestAPIKeyAcquireConcurrency(t *testing.T) {
	key := model.APIKey{ID: 9001, MaxConcurrency: 2}
	defer apiKeyRuntimeDel(key.ID)

	first, reason := APIKeyAcquire(key)
	if reason != "" {
		t.Fatalf("first request rejected: %s", reason)
	}
	second, reason := APIKeyAcquire(key)
	if reason != "" {
		t.Fatalf("second request rejected: %s", reason)
	}
	if _, reason := APIKeyAcquire(key); reason != LimitConcurrency {
		t.Fatalf("third request: got %q, want concurrency limit", reason)
	}
	first()
	first() // 重复释放不能多还名额。
	if got := APIKeyRuntimeOf(key.ID).Inflight; got != 1 {
		t.Fatalf("inflight after one release: got %d, want 1", got)
	}
	if _, reason := APIKeyAcquire(key); reason != "" {
		t.Fatalf("request after release rejected: %s", reason)
	}
	second()
}

func TestAPIKeyAcquireRPM(t *testing.T) {
	key := model.APIKey{ID: 9002, RPMLimit: 3}
	defer apiKeyRuntimeDel(key.ID)

	for i := 0; i < 3; i++ {
		release, reason := APIKeyAcquire(key)
		if reason != "" {
			t.Fatalf("request %d rejected: %s", i, reason)
		}
		release()
	}
	// 已结束的请求仍计入最近 60 秒的次数。
	if _, reason := APIKeyAcquire(key); reason != LimitRPM {
		t.Fatalf("fourth request: got %q, want rpm limit", reason)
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
	if _, reason := APIKeyAcquire(key); reason != "" {
		t.Fatalf("request after window rejected: %s", reason)
	}
}

func TestAPIKeyAcquireDailyCost(t *testing.T) {
	key := model.APIKey{ID: 9004, DailyMaxCost: 0.5}
	defer apiKeyDaily.remove(key.ID)

	if _, reason := APIKeyAcquire(key); reason != "" {
		t.Fatalf("request before spending rejected: %s", reason)
	}
	apiKeyRuntimeDel(key.ID)
	apiKeyDaily.add(key.ID, model.StatsMetrics{InputCost: 0.3, OutputCost: 0.2})
	if _, reason := APIKeyAcquire(key); reason != LimitDailyCost {
		t.Fatalf("request after spending 0.5: got %q, want daily cost limit", reason)
	}
}

func TestAPIKeyAcquireUnlimitedStillCounts(t *testing.T) {
	key := model.APIKey{ID: 9003}
	defer apiKeyRuntimeDel(key.ID)
	release, reason := APIKeyAcquire(key)
	if reason != "" {
		t.Fatalf("unlimited key rejected: %s", reason)
	}
	if got := APIKeyRuntimeOf(key.ID); got.Inflight != 1 || got.RPM != 1 {
		t.Fatalf("runtime usage: got %+v, want inflight 1 rpm 1", got)
	}
	release()
}
