package migrate

import (
	"fmt"

	"gorm.io/gorm"
)

func init() {
	RegisterAfterAutoMigration(Migration{
		Version: 15,
		Up:      migrateQuotaCycleAnchors,
	})
}

// migrateQuotaCycleAnchors 把每日、每周、每月额度共用的锚点 quota_anchor 拆到各自的 *_cycle_anchor 列。
// 拆开后清零某一档只重新开启该档的周期; 已在使用的密钥沿用原锚点, 重置时间不因升级而变化。
// 新库没有数据行, 更新不到任何行; 只改锚点为 0 的行, 中途失败可重跑。
func migrateQuotaCycleAnchors(db *gorm.DB) error {
	if db == nil {
		return fmt.Errorf("db is nil")
	}
	if !db.Migrator().HasTable("stats_api_keys") || !hasPhysicalColumn(db, "stats_api_keys", "quota_anchor") {
		return nil
	}
	for _, column := range []string{"day_cycle_anchor", "week_cycle_anchor", "month_cycle_anchor"} {
		if err := db.Table("stats_api_keys").Where("quota_anchor > 0 AND "+column+" = 0").
			Update(column, gorm.Expr("quota_anchor")).Error; err != nil {
			return fmt.Errorf("failed to copy quota anchor to %s: %w", column, err)
		}
	}
	return nil
}
