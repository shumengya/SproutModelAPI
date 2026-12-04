package op

import (
	"slices"
	"sync"
	"time"

	"github.com/bestruirui/octopus/internal/db"
	"github.com/bestruirui/octopus/internal/model"
	"github.com/charmbracelet/log"
)

// fiveHourWindow 是 5 小时额度窗口的长度。窗口仿照订阅制 AI 服务: 窗口外的第一个请求开启新窗口,
// 5 小时后整体清零, 而不是逐小时滑动; 窗口起点与已用金额记在 StatsAPIKey 上, 随统计一起落库。
const fiveHourWindow = 5 * time.Hour

// APIKeyQuotaUsage 是单个 API Key 各费用周期此刻的已用金额与重置时间 (Unix 秒)。
// 周按周一 00:00 起算, 月按 1 日 00:00 起算, 均为服务器本地时间。
type APIKeyQuotaUsage struct {
	FiveHourCost    float64 `json:"five_hour_cost"`
	FiveHourResetAt int64   `json:"five_hour_reset_at"` // 0 表示当前没有进行中的 5 小时窗口。
	DayCost         float64 `json:"day_cost"`
	DayResetAt      int64   `json:"day_reset_at"`
	WeekCost        float64 `json:"week_cost"`
	WeekResetAt     int64   `json:"week_reset_at"`
	MonthCost       float64 `json:"month_cost"`
	MonthResetAt    int64   `json:"month_reset_at"`
}

// 本周与本月今天以前各天的费用之和, 按 API Key 分; 过去的日子不会再变, 一天只从库里算一次。
var pastPeriod struct {
	lock  sync.Mutex
	date  string // 计算时的日期, 换日后重算。
	week  map[int]float64
	month map[int]float64
}

// periodStarts 返回 now 所在当天、所在周的周一与所在月 1 日的 00:00。
func periodStarts(now time.Time) (day, week, month time.Time) {
	day = time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location())
	week = day.AddDate(0, 0, -((int(now.Weekday()) + 6) % 7))
	month = time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, now.Location())
	return day, week, month
}

// fiveHourOf 返回指定 API Key 当前 5 小时窗口的已用金额与重置时间; 没有进行中的窗口时两者都为零。
func fiveHourOf(id int, now time.Time) (cost float64, resetAt int64) {
	stats, ok := statsAPIKeyCache.Get(id)
	if !ok {
		return 0, 0
	}
	if resetAt = stats.FiveHourStart + int64(fiveHourWindow/time.Second); now.Unix() < resetAt {
		return stats.FiveHourCost, resetAt
	}
	return 0, 0
}

// pastPeriodCost 返回指定 API Key 本周与本月今天以前的费用。
func pastPeriodCost(id int, now time.Time) (week, month float64) {
	date := now.Format("20060102")
	pastPeriod.lock.Lock()
	defer pastPeriod.lock.Unlock()
	if pastPeriod.date != date {
		weekMap, monthMap, err := loadPastPeriodCost(now)
		if err != nil {
			// 查不到就按零放行并在下次请求重试, 不因统计库出错把所有请求挡掉。
			log.Warnf("load api key period cost: %v", err)
			return 0, 0
		}
		pastPeriod.date, pastPeriod.week, pastPeriod.month = date, weekMap, monthMap
	}
	return pastPeriod.week[id], pastPeriod.month[id]
}

func loadPastPeriodCost(now time.Time) (week, month map[int]float64, err error) {
	_, weekStart, monthStart := periodStarts(now)
	from := min(weekStart.Format("20060102"), monthStart.Format("20060102"))
	weekFrom, monthFrom := weekStart.Format("20060102"), monthStart.Format("20060102")
	date := now.Format("20060102")

	// 刚跨日时前一天的累计可能还在内存里没落库, 以内存为准, 库里同一天的旧值跳过。
	memDate, memData := apiKeyDaily.snapshot()
	var rows []model.StatsAPIKeyDaily
	if err := db.GetDB().Where("date >= ? AND date < ?", from, date).Find(&rows).Error; err != nil {
		return nil, nil, err
	}
	if memDate != date && memDate >= from {
		rows = slices.DeleteFunc(rows, func(row model.StatsAPIKeyDaily) bool { return row.Date == memDate })
		for id, metrics := range memData {
			rows = append(rows, model.StatsAPIKeyDaily{APIKeyID: id, Date: memDate, StatsMetrics: metrics})
		}
	}

	week, month = make(map[int]float64), make(map[int]float64)
	for _, row := range rows {
		cost := row.InputCost + row.OutputCost
		if row.Date >= weekFrom {
			week[row.APIKeyID] += cost
		}
		if row.Date >= monthFrom {
			month[row.APIKeyID] += cost
		}
	}
	return week, month, nil
}

// APIKeyQuotaOf 返回指定 API Key 此刻的 5 小时、当日、本周与本月已用金额及各自的重置时间。
func APIKeyQuotaOf(id int) APIKeyQuotaUsage {
	now := time.Now()
	today := apiKeyDaily.of(id)
	todayCost := today.InputCost + today.OutputCost
	pastWeek, pastMonth := pastPeriodCost(id, now)
	dayStart, weekStart, monthStart := periodStarts(now)

	usage := APIKeyQuotaUsage{
		DayCost:      todayCost,
		DayResetAt:   dayStart.AddDate(0, 0, 1).Unix(),
		WeekCost:     pastWeek + todayCost,
		WeekResetAt:  weekStart.AddDate(0, 0, 7).Unix(),
		MonthCost:    pastMonth + todayCost,
		MonthResetAt: monthStart.AddDate(0, 1, 0).Unix(),
	}
	usage.FiveHourCost, usage.FiveHourResetAt = fiveHourOf(id, now)
	return usage
}

// addFiveHourCost 把一次请求的费用记进 5 小时窗口; 上个窗口已结束时以本次为起点开新窗口。调用方持有统计锁。
func addFiveHourCost(stats *model.StatsAPIKey, cost float64, now time.Time) {
	if now.Unix() >= stats.FiveHourStart+int64(fiveHourWindow/time.Second) {
		stats.FiveHourStart = now.Unix()
		stats.FiveHourCost = 0
	}
	stats.FiveHourCost += cost
}
