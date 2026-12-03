package model

// DefaultGroupName 是未指定分组的 API Key 所归属的分组名称; 该分组由迁移创建, 不允许删除或改名。
const DefaultGroupName = "default"

// 分组 Relay 的持久化配置，数据库中以 JSON 存储。
type GroupRelayConfig struct {
	MemberMaxAttempts                     int `json:"member_max_attempts" binding:"omitempty,min=1"`                        // 单个候选包含首次请求的总尝试次数。
	MemberRetryIntervalSeconds            int `json:"member_retry_interval_seconds" binding:"omitempty,min=1"`              // 同一成员相邻两次尝试之间的等待秒数。
	MemberNonStreamResponseTimeoutSeconds int `json:"member_non_stream_response_timeout_seconds" binding:"omitempty,min=1"` // 单个成员返回完整非流式响应的超时秒数。
	MemberStreamFirstEventTimeoutSeconds  int `json:"member_stream_first_event_timeout_seconds" binding:"omitempty,min=1"`  // 单个成员返回首个有效流事件的超时秒数。
	MemberCooldownSeconds                 int `json:"member_cooldown_seconds" binding:"omitempty,min=1"`                    // 单个候选耗尽尝试后被跳过的秒数。
	MemberAffinitySeconds                 int `json:"member_affinity_seconds" binding:"omitempty,min=0"`                    // 成员亲和时间:故障切换成功后继续保持当前成员的秒数;当前成员失败会立即结束亲和,0 表示不保持。
}

// DefaultGroupRelayConfig 返回新分组使用的 Relay 默认配置。
func DefaultGroupRelayConfig() GroupRelayConfig {
	return GroupRelayConfig{
		MemberMaxAttempts:                     2,
		MemberRetryIntervalSeconds:            3,
		MemberNonStreamResponseTimeoutSeconds: 120,
		MemberStreamFirstEventTimeoutSeconds:  30,
		MemberCooldownSeconds:                 60,
		MemberAffinitySeconds:                 300,
	}
}

// NormalizeGroupRelayConfig 补齐分组 Relay 配置中的空值。
func NormalizeGroupRelayConfig(config *GroupRelayConfig) {
	defaults := DefaultGroupRelayConfig()
	if *config == (GroupRelayConfig{}) {
		*config = defaults
		return
	}
	if config.MemberMaxAttempts < 1 {
		config.MemberMaxAttempts = defaults.MemberMaxAttempts
	}
	if config.MemberRetryIntervalSeconds < 1 {
		config.MemberRetryIntervalSeconds = defaults.MemberRetryIntervalSeconds
	}
	if config.MemberNonStreamResponseTimeoutSeconds < 1 {
		config.MemberNonStreamResponseTimeoutSeconds = defaults.MemberNonStreamResponseTimeoutSeconds
	}
	if config.MemberStreamFirstEventTimeoutSeconds < 1 {
		config.MemberStreamFirstEventTimeoutSeconds = defaults.MemberStreamFirstEventTimeoutSeconds
	}
	if config.MemberCooldownSeconds < 1 {
		config.MemberCooldownSeconds = defaults.MemberCooldownSeconds
	}
	if config.MemberAffinitySeconds < 0 {
		config.MemberAffinitySeconds = defaults.MemberAffinitySeconds
	}
}

// 中转站分组: 一组按优先级排列的渠道, API Key 绑定到分组。
// 客户端按真实模型名请求, 转发在 Key 所属分组的渠道里找提供该模型的授权, 按渠道优先级故障转移。
type Group struct {
	ID          int              `json:"id" gorm:"primaryKey"`                                        // 分组主键。
	Name        string           `json:"name" gorm:"unique;not null"`                                 // 分组名称, 如 default, vip。
	Description string           `json:"description"`                                                 // 分组说明, 仅界面展示。
	RelayConfig GroupRelayConfig `json:"relay_config" gorm:"serializer:json"`                         // 该分组的 Relay 路由配置。
	Items       []GroupItem      `json:"items" gorm:"foreignKey:GroupID;constraint:OnDelete:CASCADE"` // 分组内的渠道, 读取时按优先级排列且恒为数组。
	Models      []string         `json:"models" gorm:"-"`                                             // 分组当前可转发的模型名, 去重定序; 读取时由渠道授权现算, 供 /v1/models 与界面使用。
}

// 分组内的一个渠道。
// 读取时补齐渠道名称, 启停, 协议与模型数: 界面只需展示与排序, 无需再按主键回查渠道。
type GroupItem struct {
	ID        int      `json:"id" gorm:"primaryKey"`                                                    // 分组项主键。
	GroupID   int      `json:"group_id" gorm:"not null;index:idx_group_channel,unique"`                 // 所属分组 ID。
	ChannelID int      `json:"channel_id" gorm:"not null;index:idx_group_channel,unique"`               // 引用的渠道 ID。
	Channel   *Channel `json:"-" gorm:"foreignKey:ChannelID;references:ID;constraint:OnDelete:CASCADE"` // 仅用于声明级联外键, 渠道删除时分组项随之删除; 读取时不填充。
	Priority  int      `json:"priority" gorm:"not null"`                                                // 数值越小越优先, 决定故障转移顺序。
	Models    []string `json:"models" gorm:"serializer:json"`                                           // 只把渠道里这些对外模型放进分组; 为空表示渠道的全部模型, 含之后新加的。

	ChannelName string   `json:"channel_name" gorm:"-"` // 渠道名称。
	Enabled     bool     `json:"enabled" gorm:"-"`      // 渠道是否启用; 禁用的渠道仍列出以便移除, 但不参与转发。
	Protocols   Protocol `json:"protocols" gorm:"-"`    // 渠道全部授权的协议并集。
	ModelCount  int      `json:"model_count" gorm:"-"`  // 渠道提供的模型个数。
}

// 一次转发在分组内的一个候选目标: 某个渠道下请求模型与一份凭据的授权。
// 同一渠道可有多份凭据各自授权该模型, 它们按凭据名称排在该渠道的位置上, 依次故障转移。
type GroupRouteCandidate struct {
	GrantID     int      `json:"grant_id"`     // 渠道授权主键, 路由状态按它记录冷却。
	ChannelID   int      `json:"channel_id"`   // 所属渠道 ID。
	ChannelName string   `json:"channel_name"` // 所属渠道名称。
	KeyName     string   `json:"key_name"`     // 授权使用的凭据名称。
	Protocols   Protocol `json:"protocols"`    // 授权支持的协议位掩码。
	Available   bool     `json:"available"`    // 渠道与凭据均启用时为真; 为假的候选不参与选路, 仅供界面展示。
}

// 创建分组请求; 渠道顺序即优先级顺序。
type GroupCreateRequest struct {
	Name        string           `json:"name" binding:"required"` // 分组名称。
	Description string           `json:"description"`             // 分组说明。
	RelayConfig GroupRelayConfig `json:"relay_config"`            // Relay 路由配置, 零值由后端补默认。
	Items       []GroupItemInput `json:"items"`                   // 初始渠道集合。
}

// 分组变更请求, 只提交发生变化的字段; 分组主键走路径。
type GroupUpdateRequest struct {
	Name        *string           `json:"name,omitempty"`         // 新名称。
	Description *string           `json:"description,omitempty"`  // 新说明。
	RelayConfig *GroupRelayConfig `json:"relay_config,omitempty"` // 完整的新 Relay 配置。
	Items       *[]GroupItemInput `json:"items,omitempty"`        // 新的渠道集合, 整体替换; 提交顺序即优先级顺序。
}

// 提交分组成员时按渠道主键引用; 整体替换按渠道匹配, 已有分组项保留其主键。
type GroupItemInput struct {
	ChannelID int      `json:"channel_id" binding:"required"` // 待加入的渠道 ID。
	Models    []string `json:"models"`                        // 只加入这些对外模型; 为空表示整个渠道。
}
