package model

import (
	"fmt"
	"strings"
)

// PromptRuleAction 是规则命中后的处理方式。
type PromptRuleAction string

const (
	PromptRuleBlock   PromptRuleAction = "block"   // 直接拒绝请求, 把命中原因返回客户端。
	PromptRuleReplace PromptRuleAction = "replace" // 把命中的文本替换为 Replacement, 请求继续转发。
)

// PromptRule 是提示词拦截规则: 客户端请求体里出现 Keyword 时按 Action 处理。
// 规则由管理页维护, 每个请求转发前读取一次当前配置。
type PromptRule struct {
	ID          int              `json:"id" gorm:"primaryKey"`
	Name        string           `json:"name" gorm:"not null"`                   // 规则名称, 拒绝请求时用于向客户端说明原因; 留空时用关键词代替。
	Keyword     string           `json:"keyword" gorm:"not null"`                // 匹配文本, 按不区分大小写的字面量匹配, 不解释正则元字符。
	Action      PromptRuleAction `json:"action" gorm:"not null"`                 // 命中后的处理方式: block 或 replace。
	Replacement string           `json:"replacement" gorm:"not null;default:''"` // 替换文本; 仅在 Action 为 replace 时使用, 留空表示删掉命中文本。
	Enabled     bool             `json:"enabled" gorm:"not null;default:true"`   // 规则是否生效。
}

// Validate 收敛管理页提交的规则并做必要校验, 由创建与更新共用。
func (r *PromptRule) Validate() error {
	r.Name = strings.TrimSpace(r.Name)
	r.Keyword = strings.TrimSpace(r.Keyword)
	if r.Keyword == "" {
		return fmt.Errorf("keyword must not be empty")
	}
	switch r.Action {
	case PromptRuleBlock:
		r.Replacement = "" // 拦截不读取替换文本, 顺手清掉免得页面显示残留。
	case PromptRuleReplace:
	default:
		return fmt.Errorf("action must be block or replace")
	}
	return nil
}
