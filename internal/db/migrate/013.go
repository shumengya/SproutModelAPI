package migrate

import (
	"encoding/json"
	"fmt"
	"strings"

	"gorm.io/gorm"
)

func init() {
	RegisterBeforeAutoMigration(Migration{
		Version: 13,
		Up:      migrateDropLegacyGroups,
	})
}

// migrateDropLegacyGroups 丢弃"模型别名 -> 授权成员"结构的旧分组, 由 AutoMigrate 按"分组 -> 渠道"结构重建两张表。
// 旧分组名是客户端模型别名, 新结构下客户端直接用上游模型名请求, 两者无法一一对应, 故不做转换;
// 渠道, 凭据, 模型, 授权与统计都不在这两张表里, 不受影响。default 分组由 014 在建表后补上。
// 删表前先把 API Key 白名单里的旧分组名翻译成上游模型名, 这是唯一还引用旧分组名的地方。
// 以旧列是否存在判断是否需要执行: 新库或已迁移的库直接跳过, 中途失败重跑也安全。
func migrateDropLegacyGroups(db *gorm.DB) error {
	if db == nil {
		return fmt.Errorf("db is nil")
	}
	legacyItems := db.Migrator().HasTable("group_items") && hasPhysicalColumn(db, "group_items", "channel_grant_id")
	legacyGroups := db.Migrator().HasTable("groups") && hasPhysicalColumn(db, "groups", "mode")
	if !legacyItems && !legacyGroups {
		return nil
	}
	if legacyItems && legacyGroups {
		if err := translateAPIKeyAliases(db); err != nil {
			return err
		}
	}
	// group_items 持有指向 groups 的外键, 须先删。
	if db.Migrator().HasTable("group_items") {
		if err := db.Migrator().DropTable("group_items"); err != nil {
			return fmt.Errorf("failed to drop legacy group_items: %w", err)
		}
	}
	if db.Migrator().HasTable("groups") {
		if err := db.Migrator().DropTable("groups"); err != nil {
			return fmt.Errorf("failed to drop legacy groups: %w", err)
		}
	}
	return nil
}

// translateAPIKeyAliases 把 API Key 模型白名单里的旧分组名换成该分组成员实际指向的上游模型名。
// 旧白名单存的是分组名 (即客户端模型别名), 新结构下客户端按上游模型名请求, 不换的话这些 Key 会拒绝全部请求;
// 不认识的条目原样保留: 它可能本就是上游模型名, 丢掉会把受限的 Key 变成不受限。
func translateAPIKeyAliases(db *gorm.DB) error {
	if !db.Migrator().HasTable("api_keys") || !hasPhysicalColumn(db, "api_keys", "supported_models") {
		return nil
	}
	type aliasRow struct {
		GroupName string // 旧分组名。
		ModelName string // 成员授权指向的上游模型名。
	}
	rows := make([]aliasRow, 0)
	if err := db.Table("group_items").
		Select("groups.name AS group_name, channel_models.name AS model_name").
		Joins("JOIN groups ON groups.id = group_items.group_id").
		Joins("JOIN channel_grants ON channel_grants.id = group_items.channel_grant_id").
		Joins("JOIN channel_models ON channel_models.id = channel_grants.channel_model_id").
		Scan(&rows).Error; err != nil {
		return fmt.Errorf("failed to read legacy group members: %w", err)
	}
	modelsByAlias := make(map[string][]string)
	for _, row := range rows {
		modelsByAlias[row.GroupName] = append(modelsByAlias[row.GroupName], row.ModelName)
	}

	type apiKeyRow struct {
		ID              int    // API Key 主键。
		SupportedModels string // JSON 数组形式的白名单。
	}
	keys := make([]apiKeyRow, 0)
	if err := db.Table("api_keys").Select("id, supported_models").Find(&keys).Error; err != nil {
		return fmt.Errorf("failed to read api_keys: %w", err)
	}
	for _, key := range keys {
		var names []string
		if strings.TrimSpace(key.SupportedModels) == "" {
			continue
		}
		if err := json.Unmarshal([]byte(key.SupportedModels), &names); err != nil {
			return fmt.Errorf("failed to decode api_key %d supported_models: %w", key.ID, err)
		}
		if len(names) == 0 {
			continue
		}
		seen := make(map[string]bool)
		translated := make([]string, 0, len(names))
		for _, name := range names {
			targets, ok := modelsByAlias[name]
			if !ok {
				targets = []string{name}
			}
			for _, target := range targets {
				if !seen[target] {
					seen[target] = true
					translated = append(translated, target)
				}
			}
		}
		encoded, err := json.Marshal(translated)
		if err != nil {
			return fmt.Errorf("failed to encode api_key %d supported_models: %w", key.ID, err)
		}
		if err := db.Table("api_keys").Where("id = ?", key.ID).Update("supported_models", string(encoded)).Error; err != nil {
			return fmt.Errorf("failed to update api_key %d supported_models: %w", key.ID, err)
		}
	}
	return nil
}
