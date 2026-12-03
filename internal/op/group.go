package op

import (
	"context"
	"fmt"
	"slices"
	"sort"
	"strings"

	"github.com/bestruirui/octopus/internal/db"
	"github.com/bestruirui/octopus/internal/model"
	"github.com/bestruirui/octopus/internal/utils/cache"
	"github.com/bestruirui/octopus/internal/utils/modelname"
	"gorm.io/gorm"
)

var (
	groupCache     = cache.New[int, model.Group](16) // 按主键保存分组的库内行与分组项。
	groupNameIndex = cache.New[string, int](16)      // 分组名称对应的分组主键。
)

// GroupList 返回全部分组, 已补齐分组项展示字段与可转发模型, 按名称定序。
// 定序是为 API Key 表单的分组选择器: 那里没有排序开关, 而缓存遍历顺序随机。
func GroupList() []model.Group {
	groups := make([]model.Group, 0, groupCache.Len())
	for _, group := range groupCache.GetAll() {
		groups = append(groups, groupSnapshot(group))
	}
	sort.Slice(groups, func(i, j int) bool { return groups[i].Name < groups[j].Name })
	return groups
}

// GroupGet 返回指定分组的读取副本。
func GroupGet(id int) (model.Group, error) {
	group, ok := groupCache.Get(id)
	if !ok {
		return model.Group{}, fmt.Errorf("group not found")
	}
	return groupSnapshot(group), nil
}

// GroupOfAPIKey 返回 API Key 所归属的分组; 主键为 0 时归属 default 分组。
// 指向的分组已不存在时报错而不回落到 default: 回落会让 Key 悄悄用上本不该开放给它的渠道。
func GroupOfAPIKey(groupID int) (model.Group, error) {
	if groupID == 0 {
		id, ok := groupNameIndex.Get(model.DefaultGroupName)
		if !ok {
			return model.Group{}, fmt.Errorf("default group not found")
		}
		groupID = id
	}
	return GroupGet(groupID)
}

// GroupRouteCandidates 按优先级列出分组内提供指定模型的全部授权, 含不可用的候选。
// 同一渠道内的多份凭据按名称排在该渠道的位置上: 凭据之间没有人为顺序, 按名称至少保证每次一致。
// 返回空切片说明分组里根本没有该模型, 调用方据此立即拒绝; 非空但全不可用时则应等待渠道恢复。
func GroupRouteCandidates(group model.Group, modelName string) []model.GroupRouteCandidate {
	// 先按模型名筛出授权并按渠道归拢, 避免每个分组项都扫一遍全部授权。
	grantsByChannel := make(map[int][]model.GroupRouteCandidate)
	for _, grant := range channelGrantCache.GetAll() {
		// 客户端按对外名称请求, 映射到的上游原名不算: 想让原名也能用, 就再加一行同名模型。
		channelModel, ok := channelModelCache.Get(grant.ChannelModelID)
		if !ok || channelModel.Name != modelName {
			continue
		}
		channelKey, ok := channelKeyCache.Get(grant.ChannelKeyID)
		if !ok {
			continue
		}
		grantsByChannel[channelModel.ChannelID] = append(grantsByChannel[channelModel.ChannelID], model.GroupRouteCandidate{
			GrantID:   grant.ID,
			ChannelID: channelModel.ChannelID,
			KeyName:   channelKey.Name,
			Protocols: grant.Protocols,
			Available: channelKey.Enabled,
		})
	}

	candidates := make([]model.GroupRouteCandidate, 0)
	for _, item := range group.Items {
		if !itemAllows(item, modelName) {
			continue
		}
		channel, ok := channelCache.Get(item.ChannelID)
		if !ok {
			continue
		}
		grants := grantsByChannel[item.ChannelID]
		sort.Slice(grants, func(i, j int) bool { return grants[i].KeyName < grants[j].KeyName })
		for _, grant := range grants {
			grant.ChannelName = channel.Name
			grant.Available = grant.Available && channel.Enabled
			candidates = append(candidates, grant)
		}
	}
	return candidates
}

// GroupResolveModel 在分组的渠道里按规整后的名字找与 name 写法不同但实为同一模型的对外名称, 如 claude-sonnet-5.5 找到 claude-sonnet-5-5。
// 只在精确名称找不到时使用; 恰好一个名称命中才返回它, 命中多个时返回全部供报错, 绝不在多个模型之间替客户端猜。
func GroupResolveModel(group model.Group, name string) (string, []string) {
	target := modelname.Canonical(name)
	items := make(map[int]model.GroupItem, len(group.Items))
	for _, item := range group.Items {
		items[item.ChannelID] = item
	}
	seen := make(map[string]bool)
	matches := make([]string, 0, 1)
	for _, channelModel := range channelModelCache.GetAll() {
		item, ok := items[channelModel.ChannelID]
		if !ok || !itemAllows(item, channelModel.Name) || seen[channelModel.Name] || modelname.Canonical(channelModel.Name) != target {
			continue
		}
		seen[channelModel.Name] = true
		matches = append(matches, channelModel.Name)
	}
	slices.Sort(matches)
	if len(matches) == 1 {
		return matches[0], nil
	}
	return "", matches
}

// GroupCreate 创建分组及其渠道并刷新缓存; 渠道的提交顺序即优先级顺序。
func GroupCreate(req *model.GroupCreateRequest, ctx context.Context) (*model.Group, error) {
	name := strings.TrimSpace(req.Name)
	if name == "" {
		return nil, fmt.Errorf("group name is required")
	}
	group := model.Group{
		Name:        name,
		Description: strings.TrimSpace(req.Description),
		RelayConfig: req.RelayConfig,
		Items:       make([]model.GroupItem, 0, len(req.Items)),
	}
	model.NormalizeGroupRelayConfig(&group.RelayConfig)
	seen := make(map[int]bool, len(req.Items))
	for _, item := range req.Items {
		if seen[item.ChannelID] {
			continue
		}
		seen[item.ChannelID] = true
		group.Items = append(group.Items, model.GroupItem{ChannelID: item.ChannelID, Priority: len(group.Items) + 1, Models: normalizeItemModels(item.Models)})
	}
	if err := db.GetDB().WithContext(ctx).Create(&group).Error; err != nil {
		return nil, err
	}
	groupCache.Set(group.ID, group)
	groupNameIndex.Set(group.Name, group.ID)
	snapshot := groupSnapshot(group)
	return &snapshot, nil
}

// GroupUpdate 更新分组配置与渠道集合, 返回刷新后的分组。
func GroupUpdate(id int, req *model.GroupUpdateRequest, ctx context.Context) (*model.Group, error) {
	oldGroup, ok := groupCache.Get(id)
	if !ok {
		return nil, fmt.Errorf("group not found")
	}
	oldName := oldGroup.Name

	var selectFields []string
	updates := model.Group{ID: id}
	if req.Name != nil {
		name := strings.TrimSpace(*req.Name)
		if name == "" {
			return nil, fmt.Errorf("group name is required")
		}
		// 未指定分组的 API Key 按名称找 default, 改名会让它们全部失去归属。
		if oldName == model.DefaultGroupName && name != oldName {
			return nil, fmt.Errorf("default group cannot be renamed")
		}
		selectFields = append(selectFields, "name")
		updates.Name = name
	}
	if req.Description != nil {
		selectFields = append(selectFields, "description")
		updates.Description = strings.TrimSpace(*req.Description)
	}
	if req.RelayConfig != nil {
		config := *req.RelayConfig
		model.NormalizeGroupRelayConfig(&config)
		selectFields = append(selectFields, "relay_config")
		updates.RelayConfig = config
	}

	var group model.Group
	err := db.GetDB().WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if len(selectFields) > 0 {
			if err := tx.Model(&model.Group{}).Where("id = ?", id).Select(selectFields).Updates(&updates).Error; err != nil {
				return fmt.Errorf("failed to update group: %w", err)
			}
		}
		if req.Items != nil {
			if err := syncGroupItems(tx, id, *req.Items); err != nil {
				return err
			}
		}
		if err := tx.Preload("Items").First(&group, id).Error; err != nil {
			return fmt.Errorf("failed to load updated group: %w", err)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}

	sortGroupItems(group.Items)
	groupCache.Set(group.ID, group)
	groupNameIndex.Set(group.Name, group.ID)
	if oldName != group.Name {
		groupNameIndex.Del(oldName)
	}
	snapshot := groupSnapshot(group)
	return &snapshot, nil
}

// syncGroupItems 按提交的渠道集合新增, 重排与删除分组项。
// 分组项在分组内按渠道唯一, 以渠道为匹配依据保留已有主键; 优先级一律按提交顺序重写。
func syncGroupItems(tx *gorm.DB, groupID int, requested []model.GroupItemInput) error {
	var existing []model.GroupItem
	if err := tx.Where("group_id = ?", groupID).Find(&existing).Error; err != nil {
		return fmt.Errorf("failed to load group items: %w", err)
	}
	existingByChannel := make(map[int]model.GroupItem, len(existing))
	for _, item := range existing {
		existingByChannel[item.ChannelID] = item
	}

	seen := make(map[int]bool, len(requested))
	priority := 0
	for _, requestedItem := range requested {
		if seen[requestedItem.ChannelID] {
			continue
		}
		seen[requestedItem.ChannelID] = true
		priority++
		current, ok := existingByChannel[requestedItem.ChannelID]
		if !ok {
			newItem := model.GroupItem{GroupID: groupID, ChannelID: requestedItem.ChannelID, Priority: priority, Models: normalizeItemModels(requestedItem.Models)}
			if err := tx.Create(&newItem).Error; err != nil {
				return fmt.Errorf("failed to create group item: %w", err)
			}
			continue
		}
		models := normalizeItemModels(requestedItem.Models)
		if current.Priority != priority || !slices.Equal(current.Models, models) {
			// 整行按列更新而非 Update 单列: serializer 字段要经 Select + Updates 才会走 JSON 序列化。
			if err := tx.Model(&model.GroupItem{}).Where("id = ?", current.ID).
				Select("priority", "models").Updates(&model.GroupItem{Priority: priority, Models: models}).Error; err != nil {
				return fmt.Errorf("failed to update group item: %w", err)
			}
		}
		delete(existingByChannel, requestedItem.ChannelID)
	}

	deletedIDs := make([]int, 0, len(existingByChannel))
	for _, item := range existingByChannel {
		deletedIDs = append(deletedIDs, item.ID)
	}
	if len(deletedIDs) == 0 {
		return nil
	}
	if err := tx.Delete(&model.GroupItem{}, deletedIDs).Error; err != nil {
		return fmt.Errorf("failed to delete group items: %w", err)
	}
	return nil
}

// normalizeItemModels 去掉空白与重复的模型名并定序; 结果为空即"整个渠道", 统一存成空数组以免读出 null。
func normalizeItemModels(models []string) []string {
	out := make([]string, 0, len(models))
	for _, name := range models {
		if name = strings.TrimSpace(name); name != "" && !slices.Contains(out, name) {
			out = append(out, name)
		}
	}
	slices.Sort(out)
	return out
}

// itemAllows 判断分组项是否放行该对外模型: 未限定模型的分组项放行渠道的全部模型。
func itemAllows(item model.GroupItem, modelName string) bool {
	return len(item.Models) == 0 || slices.Contains(item.Models, modelName)
}

// GroupDel 删除分组及其分组项; default 分组与仍被 API Key 绑定的分组不允许删除。
func GroupDel(id int, ctx context.Context) error {
	group, ok := groupCache.Get(id)
	if !ok {
		return fmt.Errorf("group not found")
	}
	if group.Name == model.DefaultGroupName {
		return fmt.Errorf("default group cannot be deleted")
	}
	// 删掉被绑定的分组会让这些 Key 全部请求失败, 须先把它们改绑到别的分组。
	for _, apiKey := range apiKeyCache.GetAll() {
		if apiKey.GroupID == id {
			return fmt.Errorf("group is still bound to api key %q", apiKey.Name)
		}
	}
	if err := db.GetDB().WithContext(ctx).Delete(&model.Group{}, id).Error; err != nil {
		return fmt.Errorf("failed to delete group: %w", err)
	}
	groupCache.Del(id)
	groupNameIndex.Del(group.Name)
	return nil
}

// appendToDefaultGroup 把新建渠道追加到 default 分组末尾, 使新渠道建好即可被未指定分组的 Key 使用。
// default 分组不存在时跳过: 它由迁移创建且不可删除, 缺失只可能出现在手动改库之后。
func appendToDefaultGroup(tx *gorm.DB, channelID int) error {
	var group model.Group
	err := tx.Where("name = ?", model.DefaultGroupName).First(&group).Error
	if err == gorm.ErrRecordNotFound {
		return nil
	}
	if err != nil {
		return fmt.Errorf("failed to load default group: %w", err)
	}
	var maxPriority int
	if err := tx.Model(&model.GroupItem{}).Where("group_id = ?", group.ID).
		Select("COALESCE(MAX(priority), 0)").Scan(&maxPriority).Error; err != nil {
		return fmt.Errorf("failed to load default group items: %w", err)
	}
	if err := tx.Create(&model.GroupItem{GroupID: group.ID, ChannelID: channelID, Priority: maxPriority + 1, Models: []string{}}).Error; err != nil {
		return fmt.Errorf("failed to add channel to default group: %w", err)
	}
	return nil
}

// groupRefreshCache 从数据库刷新完整分组缓存和名称索引。
// 缓存只存库内行, 分组项的展示字段与模型列表在读取时由 groupSnapshot 现算: 它们随渠道变化。
func groupRefreshCache(ctx context.Context) error {
	groups := []model.Group{}
	if err := db.GetDB().WithContext(ctx).
		Preload("Items").
		Find(&groups).Error; err != nil {
		return err
	}
	groupCache.Clear()
	groupNameIndex.Clear()
	for _, group := range groups {
		sortGroupItems(group.Items)
		groupCache.Set(group.ID, group)
		groupNameIndex.Set(group.Name, group.ID)
	}
	return nil
}

// sortGroupItems 按优先级和主键生成稳定的分组项顺序。
func sortGroupItems(items []model.GroupItem) {
	sort.Slice(items, func(i, j int) bool {
		if items[i].Priority != items[j].Priority {
			return items[i].Priority < items[j].Priority
		}
		return items[i].ID < items[j].ID
	})
}

// groupSnapshot 为分组项补齐渠道展示字段, 并算出分组当前可转发的模型。
// 可转发的口径与选路一致: 渠道启用, 且该模型至少有一份启用凭据的授权。
func groupSnapshot(group model.Group) model.Group {
	group.Items = append(make([]model.GroupItem, 0, len(group.Items)), group.Items...)

	items := make(map[int]model.GroupItem, len(group.Items))
	for _, item := range group.Items {
		items[item.ChannelID] = item
	}
	protocolsByChannel := make(map[int]model.Protocol, len(group.Items))
	modelCountByChannel := make(map[int]int, len(group.Items))
	for _, channelModel := range channelModelCache.GetAll() {
		if item, ok := items[channelModel.ChannelID]; ok && itemAllows(item, channelModel.Name) {
			modelCountByChannel[channelModel.ChannelID]++
		}
	}
	modelSet := make(map[string]struct{})
	for _, grant := range channelGrantCache.GetAll() {
		channelModel, ok := channelModelCache.Get(grant.ChannelModelID)
		if !ok {
			continue
		}
		item, inGroup := items[channelModel.ChannelID]
		if !inGroup || !itemAllows(item, channelModel.Name) {
			continue
		}
		protocolsByChannel[channelModel.ChannelID] |= grant.Protocols
		channel, channelOK := channelCache.Get(channelModel.ChannelID)
		channelKey, keyOK := channelKeyCache.Get(grant.ChannelKeyID)
		if channelOK && keyOK && channel.Enabled && channelKey.Enabled {
			modelSet[channelModel.Name] = struct{}{}
		}
	}

	for i := range group.Items {
		// 加这一列之前的分组项读出 null, 读取侧承诺恒为数组。
		if group.Items[i].Models == nil {
			group.Items[i].Models = []string{}
		}
		channel, ok := channelCache.Get(group.Items[i].ChannelID)
		if !ok {
			continue
		}
		group.Items[i].ChannelName = channel.Name
		group.Items[i].Enabled = channel.Enabled
		group.Items[i].Protocols = protocolsByChannel[channel.ID]
		group.Items[i].ModelCount = modelCountByChannel[channel.ID]
	}

	group.Models = make([]string, 0, len(modelSet))
	for name := range modelSet {
		group.Models = append(group.Models, name)
	}
	slices.Sort(group.Models)
	return group
}
