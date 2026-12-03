package price

import (
	"testing"

	"github.com/bestruirui/octopus/internal/model"
)

// TestGetLLMPriceTolerantSpelling 覆盖版本号写法差异: 价格库按厂商习惯存 (glm 用点号, claude 用横线),
// 渠道与客户端写成另一种时仍要匹配到同一条, 且 glm-5-3 不能退回去匹配 glm-5。
func TestGetLLMPriceTolerantSpelling(t *testing.T) {
	saved := llmPrice
	defer func() { llmPrice = saved }()
	llmPrice = map[string]model.LLMPrice{
		"glm-5":             {Input: 0.6, Output: 2.7},
		"glm-5.3":           {Input: 1.2, Output: 4.2},
		"glm-5.3-flash":     {Input: 0.12, Output: 0.42},
		"claude-sonnet-5":   {Input: 2, Output: 10, CacheRead: 0.2},
		"claude-sonnet-5-5": {Input: 2, Output: 10, CacheRead: 0.1},
		"deepseek-v4-flash": {Input: 0.15, Output: 0.6},
	}
	cases := map[string]float64{
		"glm-5.3":                    1.2,
		"glm-5-3":                    1.2,
		"glm5.3":                     1.2,
		"GLM-5.3-Flash":              0.12,
		"glm-5-3-flash":              0.12,
		"glm-5":                      0.6,
		"claude-sonnet-5-5":          2,
		"claude-sonnet-5.5":          2,
		"claude-sonnet-5.5-thinking": 2,
		"claude-sonnet-5-5-high":     2,
	}
	for name, want := range cases {
		got := GetLLMPrice(name)
		if got == nil {
			t.Errorf("%s: no price, want input %v", name, want)
			continue
		}
		if got.Input != want {
			t.Errorf("%s: input %v, want %v", name, got.Input, want)
		}
	}
	// 缓存读单价区分 claude-sonnet-5 与 5-5: 5.5 的写法必须落到 5-5 而不是 5。
	if got := GetLLMPrice("claude-sonnet-5.5"); got == nil || got.CacheRead != 0.1 {
		t.Errorf("claude-sonnet-5.5 matched the wrong entry: %+v", got)
	}
	// 价格库里没有的版本不能被宽松匹配凑出来。
	if got := GetLLMPrice("deepseek-v4.1-flash"); got != nil {
		t.Errorf("deepseek-v4.1-flash should not match, got %+v", got)
	}
}
