package migrate

import (
	"fmt"

	"github.com/bestruirui/octopus/internal/model"
	"gorm.io/gorm"
)

func init() {
	RegisterAfterAutoMigration(Migration{
		Version: 14,
		Up:      migrateCreateDefaultGroup,
	})
}

// migrateCreateDefaultGroup 创建 default 分组并按渠道主键顺序放入全部现有渠道。
// 未指定分组的 API Key 归属 default, 放入全部渠道使升级后的 Key 仍能访问原有的全部模型; 新库则得到一个空的 default。
// 已存在同名分组时跳过, 不改动用户已有的配置。
func migrateCreateDefaultGroup(db *gorm.DB) error {
	if db == nil {
		return fmt.Errorf("db is nil")
	}
	var count int64
	if err := db.Model(&model.Group{}).Where("name = ?", model.DefaultGroupName).Count(&count).Error; err != nil {
		return fmt.Errorf("failed to query default group: %w", err)
	}
	if count > 0 {
		return nil
	}

	var channelIDs []int
	if err := db.Table("channels").Order("id").Pluck("id", &channelIDs).Error; err != nil {
		return fmt.Errorf("failed to list channels: %w", err)
	}
	group := model.Group{
		Name:        model.DefaultGroupName,
		RelayConfig: model.DefaultGroupRelayConfig(),
		Items:       make([]model.GroupItem, 0, len(channelIDs)),
	}
	for i, channelID := range channelIDs {
		group.Items = append(group.Items, model.GroupItem{ChannelID: channelID, Priority: i + 1, Models: []string{}})
	}
	if err := db.Create(&group).Error; err != nil {
		return fmt.Errorf("failed to create default group: %w", err)
	}
	return nil
}
