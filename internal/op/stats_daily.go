package op

import (
	"context"
	"maps"
	"sync"
	"time"

	"github.com/bestruirui/octopus/internal/db"
	"github.com/bestruirui/octopus/internal/model"
	"github.com/charmbracelet/log"
	"gorm.io/gorm/clause"
)

// dailyStats 维护一类对象 (渠道或 API Key) 今天按 ID 的累计。
// 内存里只放当天, 跨日时把前一天整份交给 save 落库再从零开始; 定期落库由 StatsSaveDB 调 flush。
type dailyStats struct {
	name string                                                                        // 日志里区分是哪一类统计。
	save func(ctx context.Context, date string, data map[int]model.StatsMetrics) error // 按 (ID, 日期) 整行写入。

	lock sync.Mutex
	date string // data 所属的日期, 20060102。
	data map[int]model.StatsMetrics
}

func today() string { return time.Now().Format("20060102") }

// add 累加某个 ID 今天的统计。
func (d *dailyStats) add(id int, metrics model.StatsMetrics) {
	date := today()
	d.lock.Lock()
	if d.date == date {
		current := d.data[id]
		current.Add(metrics)
		d.data[id] = current
		d.lock.Unlock()
		return
	}
	prevDate, prev := d.date, d.data
	d.date = date
	d.data = map[int]model.StatsMetrics{id: metrics}
	d.lock.Unlock()

	if err := d.save(context.Background(), prevDate, prev); err != nil {
		log.Warnf("save %s daily stats of %s: %v", d.name, prevDate, err)
	}
}

// snapshot 复制一份当前累计, 落库不持锁。
func (d *dailyStats) snapshot() (string, map[int]model.StatsMetrics) {
	d.lock.Lock()
	defer d.lock.Unlock()
	return d.date, maps.Clone(d.data)
}

func (d *dailyStats) flush(ctx context.Context) error {
	date, data := d.snapshot()
	return d.save(ctx, date, data)
}

// today 返回今天各 ID 的累计; 今天还没有请求的 ID 不在其中。
func (d *dailyStats) today() map[int]model.StatsMetrics {
	date, data := d.snapshot()
	if date != today() {
		return map[int]model.StatsMetrics{}
	}
	return data
}

// of 返回单个 ID 今天的累计, 每个请求都会查, 不复制整张表。
func (d *dailyStats) of(id int) model.StatsMetrics {
	d.lock.Lock()
	defer d.lock.Unlock()
	if d.date != today() {
		return model.StatsMetrics{}
	}
	return d.data[id]
}

func (d *dailyStats) remove(id int) {
	d.lock.Lock()
	delete(d.data, id)
	d.lock.Unlock()
}

// reset 用启动时从库里读到的当天数据替换内存累计。
func (d *dailyStats) reset(date string, data map[int]model.StatsMetrics) {
	d.lock.Lock()
	d.date, d.data = date, data
	d.lock.Unlock()
}

// saveDailyRows 把一天的累计按 (idColumn, date) 整行写入, 已有行整行覆盖。
func saveDailyRows[T any](ctx context.Context, idColumn, date string, data map[int]model.StatsMetrics, row func(id int, metrics model.StatsMetrics) T) error {
	if date == "" || len(data) == 0 {
		return nil
	}
	rows := make([]T, 0, len(data))
	for id, metrics := range data {
		rows = append(rows, row(id, metrics))
	}
	return db.GetDB().WithContext(ctx).Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: idColumn}, {Name: "date"}},
		UpdateAll: true,
	}).Create(&rows).Error
}

func saveChannelDaily(ctx context.Context, date string, data map[int]model.StatsMetrics) error {
	return saveDailyRows(ctx, "channel_id", date, data, func(id int, metrics model.StatsMetrics) model.StatsChannelDaily {
		return model.StatsChannelDaily{ChannelID: id, Date: date, StatsMetrics: metrics}
	})
}

func saveAPIKeyDaily(ctx context.Context, date string, data map[int]model.StatsMetrics) error {
	return saveDailyRows(ctx, "api_key_id", date, data, func(id int, metrics model.StatsMetrics) model.StatsAPIKeyDaily {
		return model.StatsAPIKeyDaily{APIKeyID: id, Date: date, StatsMetrics: metrics}
	})
}

// APIKeyTodayStats 返回各 API Key 今天的统计; 今天还没有请求的不在其中。
func APIKeyTodayStats() map[int]model.StatsMetrics {
	return apiKeyDaily.today()
}

// APIKeyDailySince 返回全部 API Key 在 since (20060102) 及之后的每日统计, 今天取内存中的最新值。
func APIKeyDailySince(ctx context.Context, since string) ([]model.StatsAPIKeyDaily, error) {
	date := today()
	var days []model.StatsAPIKeyDaily
	if err := db.GetDB().WithContext(ctx).Where("date >= ? AND date <> ?", since, date).Order("date").Find(&days).Error; err != nil {
		return nil, err
	}
	for id, metrics := range apiKeyDaily.today() {
		days = append(days, model.StatsAPIKeyDaily{APIKeyID: id, Date: date, StatsMetrics: metrics})
	}
	return days, nil
}
