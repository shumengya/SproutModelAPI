package model

type StatsMetrics struct {
	InputToken     int64   `json:"input_token" gorm:"bigint"`
	OutputToken    int64   `json:"output_token" gorm:"bigint"`
	InputCost      float64 `json:"input_cost" gorm:"type:real"`
	OutputCost     float64 `json:"output_cost" gorm:"type:real"`
	WaitTime       int64   `json:"wait_time" gorm:"bigint"`
	RequestSuccess int64   `json:"request_success" gorm:"bigint"`
	RequestFailed  int64   `json:"request_failed" gorm:"bigint"`
	// 以下各项只在部署了它们的版本之后才开始累计, 更早的数据为 0。
	CacheReadToken  int64 `json:"cache_read_token" gorm:"bigint;not null;default:0"`  // 输入中命中缓存的 Token, 已含在 InputToken 内。
	CacheWriteToken int64 `json:"cache_write_token" gorm:"bigint;not null;default:0"` // 输入中写入缓存的 Token, 已含在 InputToken 内。
	// 首字与输出速度按整个请求计, 只在请求级统计 (总计, 按日, 按小时, API Key) 里累计; 渠道统计的 WaitTime 本就是到首个事件为止。
	FirstTokenTime  int64 `json:"first_token_time" gorm:"bigint;not null;default:0"`  // 首字延迟之和 (毫秒), 非流式请求取完整响应耗时。
	FirstTokenCount int64 `json:"first_token_count" gorm:"bigint;not null;default:0"` // 计入 FirstTokenTime 的请求数。
	StreamTime      int64 `json:"stream_time" gorm:"bigint;not null;default:0"`       // 流式输出阶段 (首字到结束) 耗时之和 (毫秒)。
	StreamToken     int64 `json:"stream_token" gorm:"bigint;not null;default:0"`      // 计入 StreamTime 的请求的输出 Token 之和, 与 StreamTime 相除即输出速度。
}

// StatsMetricsColumns 是 StatsMetrics 平铺到各统计表上的列名, 按列更新统计时共用。
var StatsMetricsColumns = []string{
	"input_token", "output_token", "input_cost", "output_cost", "wait_time", "request_success", "request_failed",
	"cache_read_token", "cache_write_token", "first_token_time", "first_token_count", "stream_time", "stream_token",
}

type StatsTotal struct {
	ID int `gorm:"primaryKey"`
	StatsMetrics
}

type StatsHourly struct {
	Hour int    `json:"hour" gorm:"primaryKey"`
	Date string `json:"date" gorm:"not null"` // 记录最后更新日期，格式：20060102
	StatsMetrics
}

type StatsDaily struct {
	Date string `json:"date" gorm:"primaryKey"`
	StatsMetrics
}

type StatsAPIKey struct {
	APIKeyID   int   `json:"api_key_id" gorm:"primaryKey"`
	LastUsedAt int64 `json:"last_used_at" gorm:"not null;default:0"` // 最近一次请求结束的 Unix 秒, 0 表示从未使用。
	// 5 小时额度窗口: 起点 (Unix 秒) 与窗口内已用金额; 起点 5 小时后窗口作废, 下一个请求开新窗口。
	FiveHourStart int64   `json:"five_hour_start" gorm:"not null;default:0"`
	FiveHourCost  float64 `json:"five_hour_cost" gorm:"not null;default:0"`
	QuotaAnchor   int64   `json:"quota_anchor" gorm:"not null;default:0"` // 首次请求的 Unix 秒, 0 表示还没用过。
	// 上次"全部清零"时的累计费用; 累计额度只算这之后的花费, 累计统计本身不动。
	TotalResetCost float64    `json:"total_reset_cost" gorm:"not null;default:0"`
	DayCycle       QuotaCycle `json:"day_cycle" gorm:"embedded;embeddedPrefix:day_cycle_"`
	WeekCycle      QuotaCycle `json:"week_cycle" gorm:"embedded;embeddedPrefix:week_cycle_"`
	MonthCycle     QuotaCycle `json:"month_cycle" gorm:"embedded;embeddedPrefix:month_cycle_"`
	StatsMetrics
}

// QuotaCycle 是一种额度 (每日/每周/每月) 的周期状态。周期从 Anchor 起按固定长度连续滚动;
// Start 不是当前周期的起点时, 说明当前周期还没有花费。
type QuotaCycle struct {
	Anchor int64   `json:"anchor" gorm:"not null;default:0"` // 周期锚点 (Unix 秒), 0 表示尚未开始: 首次使用或清零后, 由下一个请求开启。
	Start  int64   `json:"start" gorm:"not null;default:0"`  // 记账所在周期的起点 (Unix 秒)。
	Cost   float64 `json:"cost" gorm:"not null;default:0"`
}

// StatsAPIKeyDaily 是单个 API Key 按日累计的请求级统计, 供密钥页的今日用量与近 30 天趋势使用。
type StatsAPIKeyDaily struct {
	APIKeyID int    `json:"api_key_id" gorm:"primaryKey;autoIncrement:false"`
	Date     string `json:"date" gorm:"primaryKey"` // 20060102
	StatsMetrics
}

// StatsHour 是按自然小时累计的请求级统计, 供近 24 小时与近 7 天的小时粒度趋势使用。
// StatsHourly 只有 24 个按钟点复用的槽位, 跨不出一天, 故另建此表; 只保留最近 31 天。
type StatsHour struct {
	Hour int64 `json:"hour" gorm:"primaryKey;autoIncrement:false"` // 该小时起点的 Unix 秒, 按本地时区取整点。
	StatsMetrics
}

// StatsChannelDaily 是单个渠道按日累计的统计, 口径与渠道累计统计相同 (按轮次计, 失败轮次也算)。
type StatsChannelDaily struct {
	ChannelID int    `json:"channel_id" gorm:"primaryKey;autoIncrement:false"`
	Date      string `json:"date" gorm:"primaryKey"` // 20060102
	StatsMetrics
}

// Add aggregates another StatsMetrics into the current one.
func (s *StatsMetrics) Add(delta StatsMetrics) {
	s.InputToken += delta.InputToken
	s.OutputToken += delta.OutputToken
	s.InputCost += delta.InputCost
	s.OutputCost += delta.OutputCost
	s.WaitTime += delta.WaitTime
	s.RequestSuccess += delta.RequestSuccess
	s.RequestFailed += delta.RequestFailed
	s.CacheReadToken += delta.CacheReadToken
	s.CacheWriteToken += delta.CacheWriteToken
	s.FirstTokenTime += delta.FirstTokenTime
	s.FirstTokenCount += delta.FirstTokenCount
	s.StreamTime += delta.StreamTime
	s.StreamToken += delta.StreamToken
}
