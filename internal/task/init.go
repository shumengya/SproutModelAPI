package task

import (
	"context"
	"time"

	"github.com/bestruirui/octopus/internal/model"
	"github.com/bestruirui/octopus/internal/op"
	"github.com/bestruirui/octopus/internal/price"
	"github.com/charmbracelet/log"
)

const (
	TaskPriceUpdate = "price_update"
	TaskStatsSave   = "stats_save"
	TaskCleanLLM    = "clean_llm"
)

func Init() {
	priceUpdateIntervalHours, err := op.SettingGetInt(model.SettingKeyModelInfoUpdateInterval)
	if err != nil {
		log.Errorf("failed to get model info update interval: %v", err)
		return
	}
	priceUpdateInterval := time.Duration(priceUpdateIntervalHours) * time.Hour
	// 注册价格更新任务
	Register(string(model.SettingKeyModelInfoUpdateInterval), priceUpdateInterval, true, func() {
		if err := price.UpdateLLMPrice(context.Background()); err != nil {
			log.Warnf("failed to update price info: %v", err)
			return
		}
		FillZeroPrices()
	})

	// 注册统计保存任务
	statsSaveIntervalMinutes, err := op.SettingGetInt(model.SettingKeyStatsSaveInterval)
	if err != nil {
		log.Warnf("failed to get stats save interval: %v", err)
		return
	}
	statsSaveInterval := time.Duration(statsSaveIntervalMinutes) * time.Minute
	Register(TaskStatsSave, statsSaveInterval, false, op.StatsSaveDBTask)
}

// FillZeroPrices 用刚更新的价格库补齐价格页里全为 0 的条目; 定时任务与手动更新价格共用。
// 全 0 通常是建条目时价格库没匹配上 (写法不同, 或价格库当时还没收录该模型), 价格库更新或匹配规则改进后应自动补上;
// 只动全 0 的条目: 价格非 0 的可能是管理员手动改过的, 不能被覆盖。
func FillZeroPrices() {
	filled := make([]model.LLMInfo, 0)
	for _, info := range op.LLMList() {
		if info.LLMPrice != (model.LLMPrice{}) {
			continue
		}
		matched := price.GetLLMPrice(info.Name)
		if matched == nil || *matched == (model.LLMPrice{}) {
			continue
		}
		info.LLMPrice = *matched
		filled = append(filled, info)
	}
	if len(filled) == 0 {
		return
	}
	if err := op.LLMBatchSave(filled, context.Background()); err != nil {
		log.Warnf("failed to fill zero prices: %v", err)
		return
	}
	names := make([]string, len(filled))
	for i, info := range filled {
		names[i] = info.Name
	}
	log.Infof("filled prices for %v", names)
}
