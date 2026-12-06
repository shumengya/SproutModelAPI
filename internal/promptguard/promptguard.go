// Package promptguard 按管理页配置的规则检查客户端请求体: 命中拦截规则时拒绝请求, 命中替换规则时改写请求体。
package promptguard

import (
	"bytes"
	"encoding/json"
	"fmt"
	"regexp"
	"strings"

	"github.com/bestruirui/octopus/internal/model"
)

// Rule 是编译后的规则。关键词按字面量匹配: 只忽略大小写, 不解释正则元字符,
// 免得管理员写一个 "." 就把所有请求拦下来。
type Rule struct {
	Name        string
	Action      model.PromptRuleAction
	Keyword     string
	Replacement string
	pattern     *regexp.Regexp
}

// Hit 描述本次请求命中的规则。
type Hit struct {
	Name   string
	Action model.PromptRuleAction
}

// Error 返回可直接回给客户端的拦截原因; 规则没命名时退回关键词, 让客户端知道触发了什么。
func (h *Hit) Error() error {
	name := h.Name
	if name == "" {
		name = "prompt guard"
	}
	return fmt.Errorf("request blocked by prompt guard rule %q", name)
}

// Compile 编译启用的规则; 关键词为空或处理方式未知的规则跳过, 坏配置不能让转发失败。
func Compile(rules []model.PromptRule) []Rule {
	compiled := make([]Rule, 0, len(rules))
	for _, rule := range rules {
		keyword := strings.TrimSpace(rule.Keyword)
		if !rule.Enabled || keyword == "" {
			continue
		}
		if rule.Action != model.PromptRuleBlock && rule.Action != model.PromptRuleReplace {
			continue
		}
		compiled = append(compiled, Rule{
			Name:        rule.Name,
			Action:      rule.Action,
			Keyword:     keyword,
			Replacement: rule.Replacement,
			pattern:     regexp.MustCompile(`(?i)` + regexp.QuoteMeta(keyword)),
		})
	}
	return compiled
}

// Apply 检查请求体, 返回改写后的请求体。
// 命中拦截规则时返回原始请求体与命中信息, 由调用方拒绝请求; 命中替换规则时替换所有字符串里的命中文本后
// 重新序列化请求体, 未命中时原样返回。请求体不是 JSON 时只做拦截检查: 替换会破坏多段 (multipart) 正文。
func Apply(body []byte, rules []Rule) ([]byte, *Hit) {
	if len(rules) == 0 {
		return body, nil
	}
	decoder := json.NewDecoder(bytes.NewReader(body))
	decoder.UseNumber() // 保持数字原样, 否则时间戳之类会被写成科学计数法。
	var value any
	if err := decoder.Decode(&value); err != nil {
		return body, inspectRaw(body, rules)
	}
	changed := false
	value, hit := inspectValue(value, rules, &changed)
	if hit != nil {
		return body, hit
	}
	if !changed {
		return body, nil
	}
	out, err := json.Marshal(value)
	if err != nil {
		return body, nil
	}
	return out, nil
}

// inspectRaw 在非 JSON 正文 (如 multipart) 上按原文检查拦截规则; 替换不做, 否则会把正文改坏。
func inspectRaw(body []byte, rules []Rule) *Hit {
	for _, rule := range rules {
		if rule.Action == model.PromptRuleBlock && rule.pattern.Match(body) {
			return &Hit{Name: rule.Name, Action: rule.Action}
		}
	}
	return nil
}

// structuralKeys 下的值是协议结构而不是提示词: 改写会把请求改坏 (关键词是 system 时 role 被替换, 是模型名一部分时 model 被替换),
// 签名与 base64 数据被改动则上游校验失败, 所以拦截和替换都跳过这些字段。
var structuralKeys = map[string]struct{}{
	"model": {}, "role": {}, "type": {}, "id": {}, "name": {},
	"tool_call_id": {}, "tool_use_id": {}, "call_id": {},
	"media_type": {}, "mime_type": {}, "mimeType": {}, "url": {}, "data": {},
	"signature": {}, "encrypted_content": {}, "thoughtSignature": {},
}

// inspectValue 深度遍历 JSON 值, 只处理字符串: 系统提示词, 消息内容, 工具描述都在这类字段里。
func inspectValue(value any, rules []Rule, changed *bool) (any, *Hit) {
	switch v := value.(type) {
	case string:
		return inspectString(v, rules, changed)
	case []any:
		for i := range v {
			item, hit := inspectValue(v[i], rules, changed)
			if hit != nil {
				return nil, hit
			}
			v[i] = item
		}
		return v, nil
	case map[string]any:
		for key := range v {
			if _, skip := structuralKeys[key]; skip {
				continue
			}
			item, hit := inspectValue(v[key], rules, changed)
			if hit != nil {
				return nil, hit
			}
			v[key] = item
		}
		return v, nil
	default:
		return value, nil
	}
}

func inspectString(s string, rules []Rule, changed *bool) (any, *Hit) {
	// 拦截优先于替换: 同一条请求里同时出现两类命中时整条拒绝, 不把部分改写的正文发出去。
	for i := range rules {
		if rules[i].Action == model.PromptRuleBlock && rules[i].pattern.MatchString(s) {
			return s, &Hit{Name: rules[i].Name, Action: rules[i].Action}
		}
	}
	out := s
	for i := range rules {
		rule := &rules[i]
		if rule.Action != model.PromptRuleReplace || !rule.pattern.MatchString(out) {
			continue
		}
		// 字面量替换: 管理员写的 $ 一类字符原样保留, 不被当成正则展开。
		out = rule.pattern.ReplaceAllLiteralString(out, rule.Replacement)
		*changed = true
	}
	return out, nil
}
