package op

import (
	"context"
	"time"

	"github.com/bestruirui/octopus/internal/db"
	"github.com/bestruirui/octopus/internal/model"
	"gorm.io/gorm/clause"
)

// RequestLogMaxID 返回已持久化请求的最大 ID, 进程内请求 ID 从它之后接续; 没有记录时为 0。
func RequestLogMaxID(ctx context.Context) (uint64, error) {
	var maxID uint64
	err := db.GetDB().WithContext(ctx).Model(&model.RequestLog{}).Select("COALESCE(MAX(id), 0)").Scan(&maxID).Error
	return maxID, err
}

// RequestLogSave 写入一条请求摘要; 同 ID 已存在时覆盖, 使重试写入是幂等的。
func RequestLogSave(ctx context.Context, log *model.RequestLog) error {
	return db.GetDB().WithContext(ctx).Clauses(clause.OnConflict{UpdateAll: true}).Create(log).Error
}

// RequestLogList 按 ID 倒序返回 beforeID 之前的至多 limit 条摘要; beforeID 为 0 表示从最新开始。
func RequestLogList(ctx context.Context, beforeID uint64, limit int) ([]model.RequestLog, error) {
	logs := make([]model.RequestLog, 0, limit)
	query := db.GetDB().WithContext(ctx).Order("id DESC").Limit(limit)
	if beforeID > 0 {
		query = query.Where("id < ?", beforeID)
	}
	return logs, query.Find(&logs).Error
}

// RequestLogStartedAt 返回指定请求的开始时间, 用于定位它的链路文件所在的日期目录。
func RequestLogStartedAt(ctx context.Context, id uint64) (time.Time, error) {
	var log model.RequestLog
	err := db.GetDB().WithContext(ctx).Select("id", "started_at").First(&log, id).Error
	return log.StartedAt, err
}

// RequestLogDeleteBefore 删除开始时间早于 cutoff 的摘要, 返回删除条数。
func RequestLogDeleteBefore(ctx context.Context, cutoff time.Time) (int64, error) {
	result := db.GetDB().WithContext(ctx).Where("started_at < ?", cutoff).Delete(&model.RequestLog{})
	return result.RowsAffected, result.Error
}

// RequestLogClear 删除全部摘要。
func RequestLogClear(ctx context.Context) error {
	return db.GetDB().WithContext(ctx).Where("1 = 1").Delete(&model.RequestLog{}).Error
}
