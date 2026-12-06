package op

import (
	"context"
	"fmt"
	"sort"
	"sync/atomic"

	"github.com/bestruirui/octopus/internal/db"
	"github.com/bestruirui/octopus/internal/model"
	"github.com/bestruirui/octopus/internal/promptguard"
	"github.com/bestruirui/octopus/internal/utils/cache"
)

var promptRuleCache = cache.New[int, model.PromptRule](16)

// promptGuardRules 是编译后的启用规则。转发路径每个请求都要读一次, 放在缓存外单独缓存,
// 规则变化时整份替换, 避免逐请求重复编译正则。
var promptGuardRules atomic.Pointer[[]promptguard.Rule]

func promptRuleRefreshCache(ctx context.Context) error {
	var rules []model.PromptRule
	if err := db.GetDB().WithContext(ctx).Order("id").Find(&rules).Error; err != nil {
		return fmt.Errorf("failed to get prompt rules: %w", err)
	}
	promptRuleCache.Clear()
	for _, rule := range rules {
		promptRuleCache.Set(rule.ID, rule)
	}
	promptRuleSetCompiled()
	return nil
}

// promptRuleSetCompiled 从规则缓存重建编译结果, 任何一处规则变化后都要调用。
func promptRuleSetCompiled() {
	cached := promptRuleCache.GetAll()
	rules := make([]model.PromptRule, 0, len(cached))
	for _, rule := range cached {
		rules = append(rules, rule)
	}
	sort.Slice(rules, func(i, j int) bool { return rules[i].ID < rules[j].ID })
	compiled := promptguard.Compile(rules)
	promptGuardRules.Store(&compiled)
}

// PromptGuardRules 返回当前启用的拦截规则, 供转发入口逐请求检查。
func PromptGuardRules() []promptguard.Rule {
	if rules := promptGuardRules.Load(); rules != nil {
		return *rules
	}
	return nil
}

// PromptRuleList 返回全部规则, 按主键升序。
func PromptRuleList() []model.PromptRule {
	rules := make([]model.PromptRule, 0, promptRuleCache.Len())
	for _, rule := range promptRuleCache.GetAll() {
		rules = append(rules, rule)
	}
	sort.Slice(rules, func(i, j int) bool { return rules[i].ID < rules[j].ID })
	return rules
}

func PromptRuleCreate(rule *model.PromptRule, ctx context.Context) error {
	if err := rule.Validate(); err != nil {
		return err
	}
	rule.ID = 0
	if err := db.GetDB().WithContext(ctx).Create(rule).Error; err != nil {
		return fmt.Errorf("failed to create prompt rule: %w", err)
	}
	promptRuleCache.Set(rule.ID, *rule)
	promptRuleSetCompiled()
	return nil
}

func PromptRuleUpdate(rule *model.PromptRule, ctx context.Context) error {
	if err := rule.Validate(); err != nil {
		return err
	}
	if _, ok := promptRuleCache.Get(rule.ID); !ok {
		return fmt.Errorf("prompt rule not found")
	}
	if err := db.GetDB().WithContext(ctx).Save(rule).Error; err != nil {
		return fmt.Errorf("failed to update prompt rule: %w", err)
	}
	promptRuleCache.Set(rule.ID, *rule)
	promptRuleSetCompiled()
	return nil
}

func PromptRuleDelete(id int, ctx context.Context) error {
	if _, ok := promptRuleCache.Get(id); !ok {
		return fmt.Errorf("prompt rule not found")
	}
	result := db.GetDB().WithContext(ctx).Delete(&model.PromptRule{ID: id})
	if result.Error != nil {
		return fmt.Errorf("failed to delete prompt rule: %w", result.Error)
	}
	if result.RowsAffected == 0 {
		return fmt.Errorf("prompt rule not found")
	}
	promptRuleCache.Del(id)
	promptRuleSetCompiled()
	return nil
}
