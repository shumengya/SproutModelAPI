package model

type APIKey struct {
	ID              int      `json:"id" gorm:"primaryKey"`
	Name            string   `json:"name" gorm:"not null"`
	APIKey          string   `json:"api_key" gorm:"not null"`
	Enabled         bool     `json:"enabled" gorm:"default:true"`
	ExpireAt        int64    `json:"expire_at,omitempty"`
	MaxCost         float64  `json:"max_cost,omitempty"`                      // 累计费用上限 (美元), 0 表示不限。
	FiveHourMaxCost float64  `json:"five_hour_max_cost,omitempty"`            // 5 小时窗口内的费用上限 (美元), 窗口从窗口外的第一个请求起算, 0 表示不限。
	DailyMaxCost    float64  `json:"daily_max_cost,omitempty"`                // 每日费用上限 (美元), 周期从首次请求起每 24 小时滚动, 0 表示不限。
	WeeklyMaxCost   float64  `json:"weekly_max_cost,omitempty"`               // 每周费用上限 (美元), 周期从首次请求起每 7 天滚动, 0 表示不限。
	MonthlyMaxCost  float64  `json:"monthly_max_cost,omitempty"`              // 每月费用上限 (美元), 周期从首次请求起按月滚动 (同日同时刻), 0 表示不限。
	MaxConcurrency  int      `json:"max_concurrency,omitempty"`               // 同时进行中的请求数上限, 0 表示不限。
	RPMLimit        int      `json:"rpm_limit,omitempty"`                     // 最近 60 秒内的请求数上限, 0 表示不限。
	GroupID         int      `json:"group_id" gorm:"not null;default:0"`      // 所属分组 ID; 0 表示归属 default 分组, 使旧 Key 与旧备份无需改写即可继续使用。
	SupportedModels []string `json:"supported_models" gorm:"serializer:json"` // 在所属分组内进一步限定可用的模型名称, 空表示不限制; 以 JSON 数组存储。
}
