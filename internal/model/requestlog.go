package model

import "time"

// RequestLog 是一条已结束请求的持久化摘要, 供日志页在进程重启后仍能翻看历史。
// 摘要整体以 JSON 存进 Overview, 与实时状态流的消息同构, 前端无需为历史另建类型;
// 单列出来的几项只为排序与筛选建索引。完整链路体积大, 不进数据库, 另存为 data/logs 下的压缩文件。
type RequestLog struct {
	ID        uint64    `gorm:"primaryKey;autoIncrement:false"` // 与进程内请求 ID 相同; 启动时从这里接续, 重启后不会重号。
	StartedAt time.Time `gorm:"not null;index"`                 // 请求到达时间, 按它清理过期摘要与定位链路文件所在的日期目录。
	Status    string    `gorm:"not null;size:16;index"`         // 终态: success / failed / canceled。
	Model     string    `gorm:"not null;size:191;index"`        // 对外模型名; 191 是 MySQL utf8mb4 下可建索引的最大长度。
	APIKeyID  int       `gorm:"not null;index"`                 // 发起请求的 API Key。
	Overview  string    `gorm:"type:text;not null"`             // 请求结束时的完整状态快照 JSON。
}
