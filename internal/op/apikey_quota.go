package op

import (
	"fmt"
	"time"

	"github.com/bestruirui/octopus/internal/model"
)

// fiveHourWindow 是 5 小时额度窗口的长度。窗口仿照订阅制 AI 服务: 窗口外的第一个请求开启新窗口,
// 5 小时后整体清零, 而不是逐小时滑动; 窗口起点与已用金额记在 StatsAPIKey 上, 随统计一起落库。
const fiveHourWindow = 5 * time.Hour

// 每日、每周、每月额度仿照订阅计费周期: 以首次请求 (或清零后的第一个请求) 的时刻为锚点, 之后按固定周期连续滚动,
// 不管期间有没有使用; 周期结束时未用完的额度作废, 不顺延。三种周期各有锚点, 清零某一档不影响更大的档位。
type quotaPeriod int

const (
	periodDay quotaPeriod = iota
	periodWeek
	periodMonth
)

// APIKeyQuotaUsage 是单个 API Key 各费用周期此刻的已用金额与重置时间 (Unix 秒)。
// 重置时间为 0 表示周期尚未开始: 5 小时窗口在窗口外的第一个请求时开启, 其余周期在首次请求或清零后的第一个请求时开启。
// TotalCost 是累计额度已用的金额, 不重置, 只在"全部清零"时归零。
type APIKeyQuotaUsage struct {
	FiveHourCost    float64 `json:"five_hour_cost"`
	FiveHourResetAt int64   `json:"five_hour_reset_at"`
	DayCost         float64 `json:"day_cost"`
	DayResetAt      int64   `json:"day_reset_at"`
	WeekCost        float64 `json:"week_cost"`
	WeekResetAt     int64   `json:"week_reset_at"`
	MonthCost       float64 `json:"month_cost"`
	MonthResetAt    int64   `json:"month_reset_at"`
	TotalCost       float64 `json:"total_cost"`
}

// addMonths 返回 t 之后第 n 个月的同日同时刻; 目标月没有这一天时取当月最后一天, 如 1 月 31 日起算的下个月是 2 月 28/29 日。
func addMonths(t time.Time, n int) time.Time {
	first := time.Date(t.Year(), t.Month()+time.Month(n), 1, t.Hour(), t.Minute(), t.Second(), 0, t.Location())
	last := first.AddDate(0, 1, -1).Day()
	return first.AddDate(0, 0, min(t.Day(), last)-1)
}

// cycleOf 返回以 anchor 为锚点的周期中 now 所在的那一个 [start, end), 均为 Unix 秒。
func cycleOf(period quotaPeriod, anchor int64, now time.Time) (start, end int64) {
	switch period {
	case periodMonth:
		from := time.Unix(anchor, 0).In(now.Location())
		n := (now.Year()-from.Year())*12 + int(now.Month()-from.Month())
		if addMonths(from, n).After(now) {
			n--
		}
		return addMonths(from, n).Unix(), addMonths(from, n+1).Unix()
	default:
		length := int64(24 * time.Hour / time.Second)
		if period == periodWeek {
			length *= 7
		}
		start = anchor + (now.Unix()-anchor)/length*length
		return start, start + length
	}
}

// cycleField 返回统计里记录该周期费用的字段。
func cycleField(stats *model.StatsAPIKey, period quotaPeriod) *model.QuotaCycle {
	switch period {
	case periodDay:
		return &stats.DayCycle
	case periodWeek:
		return &stats.WeekCycle
	default:
		return &stats.MonthCycle
	}
}

// quotaOf 返回指定 API Key 在 now 时刻某个周期的已用金额与重置时间; 周期尚未开始时两者都为零。
func quotaOf(stats model.StatsAPIKey, period quotaPeriod, now time.Time) (cost float64, resetAt int64) {
	cycle := cycleField(&stats, period)
	if cycle.Anchor == 0 {
		return 0, 0
	}
	start, end := cycleOf(period, cycle.Anchor, now)
	// 记录的周期起点不是当前周期, 说明本周期还没有花费。
	if cycle.Start == start {
		cost = cycle.Cost
	}
	return cost, end
}

// APIKeyTotalQuotaCost 返回累计额度已用的金额: 上次"全部清零"之后的累计花费。
func APIKeyTotalQuotaCost(stats model.StatsAPIKey) float64 {
	return stats.InputCost + stats.OutputCost - stats.TotalResetCost
}

// fiveHourOf 返回当前 5 小时窗口的已用金额与重置时间; 没有进行中的窗口时两者都为零。
func fiveHourOf(stats model.StatsAPIKey, now time.Time) (cost float64, resetAt int64) {
	if resetAt = stats.FiveHourStart + int64(fiveHourWindow/time.Second); now.Unix() < resetAt {
		return stats.FiveHourCost, resetAt
	}
	return 0, 0
}

func apiKeyQuotaAt(id int, now time.Time) APIKeyQuotaUsage {
	stats, _ := statsAPIKeyCache.Get(id)
	var usage APIKeyQuotaUsage
	usage.FiveHourCost, usage.FiveHourResetAt = fiveHourOf(stats, now)
	usage.DayCost, usage.DayResetAt = quotaOf(stats, periodDay, now)
	usage.WeekCost, usage.WeekResetAt = quotaOf(stats, periodWeek, now)
	usage.MonthCost, usage.MonthResetAt = quotaOf(stats, periodMonth, now)
	usage.TotalCost = APIKeyTotalQuotaCost(stats)
	return usage
}

// APIKeyQuotaOf 返回指定 API Key 此刻的 5 小时、每日、每周与每月已用金额及各自的重置时间。
func APIKeyQuotaOf(id int) APIKeyQuotaUsage {
	return apiKeyQuotaAt(id, time.Now())
}

// addQuotaCost 把一次请求的费用记进各额度周期。调用方持有统计锁。
// 5 小时窗口已结束时以本次为起点开新窗口; 每日、每周、每月周期尚未开始时以本次为锚点开启。
func addQuotaCost(stats *model.StatsAPIKey, cost float64, now time.Time) {
	if now.Unix() >= stats.FiveHourStart+int64(fiveHourWindow/time.Second) {
		stats.FiveHourStart = now.Unix()
		stats.FiveHourCost = 0
	}
	stats.FiveHourCost += cost

	if stats.QuotaAnchor == 0 {
		stats.QuotaAnchor = now.Unix()
	}
	for _, period := range []quotaPeriod{periodDay, periodWeek, periodMonth} {
		cycle := cycleField(stats, period)
		if cycle.Anchor == 0 {
			cycle.Anchor = now.Unix()
		}
		start, _ := cycleOf(period, cycle.Anchor, now)
		if cycle.Start != start {
			cycle.Start, cycle.Cost = start, 0
		}
		cycle.Cost += cost
	}
}

// QuotaScope 是一次额度清零的档位。档位逐级包含: 清零某一档时连同更小的档位一起清零,
// 否则大档位清零后小档位仍是满的, 密钥照样用不了。
type QuotaScope string

const (
	QuotaScopeFiveHour QuotaScope = "five_hour"
	QuotaScopeDaily    QuotaScope = "daily"
	QuotaScopeWeekly   QuotaScope = "weekly"
	QuotaScopeMonthly  QuotaScope = "monthly"
	QuotaScopeAll      QuotaScope = "all" // 四种周期再加累计额度。
)

var quotaScopeLevel = map[QuotaScope]int{
	QuotaScopeFiveHour: 0,
	QuotaScopeDaily:    1,
	QuotaScopeWeekly:   2,
	QuotaScopeMonthly:  3,
	QuotaScopeAll:      4,
}

// APIKeyResetQuota 清零指定档位及其以下各档的已用金额。被清零的周期回到"尚未开始", 由下一个请求重新开启并计时;
// 累计额度清零只移动起算点, 累计统计与历史记录不变。清零前已发出、之后才结束的请求, 费用记入新周期。
func APIKeyResetQuota(id int, scope QuotaScope) error {
	level, ok := quotaScopeLevel[scope]
	if !ok {
		return fmt.Errorf("unknown quota scope %q", scope)
	}
	statsAPIKeyCacheNeedUpdateLock.Lock()
	defer statsAPIKeyCacheNeedUpdateLock.Unlock()
	stats, ok := statsAPIKeyCache.Get(id)
	if !ok {
		return nil // 还没有任何统计, 没有可清零的。
	}
	stats.FiveHourStart, stats.FiveHourCost = 0, 0
	for i, cycle := range []*model.QuotaCycle{&stats.DayCycle, &stats.WeekCycle, &stats.MonthCycle} {
		if level > i {
			*cycle = model.QuotaCycle{}
		}
	}
	if scope == QuotaScopeAll {
		stats.TotalResetCost = stats.InputCost + stats.OutputCost
	}
	statsAPIKeyCache.Set(id, stats)
	statsAPIKeyCacheNeedUpdate[id] = struct{}{}
	return nil
}
