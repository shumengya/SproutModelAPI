// Package modelname 规整模型名的常见写法差异, 供价格匹配与路由容错共用。
package modelname

import "strings"

// Canonical 把模型名规整成便于比较的形式, 只消除写法差异, 不改变模型含义:
//   - 大小写, 下划线与空格: Claude_Sonnet 5.5 与 claude-sonnet-5.5 视为相同;
//   - 版本号分隔符: 两侧都是 1~2 位数字时, 点号, 横线与下划线等价, 如 glm-5-3 与 glm-5.3, claude-sonnet-5.5 与 claude-sonnet-5-5;
//     限定 1~2 位是为了不把日期与参数规模当成版本号, 如 claude-sonnet-4-5-20250929 的 -20250929, qwen3-235b 的 -235b 保持原样;
//   - 字母与 1~2 位版本数字之间的横线可有可无, 如 glm5.3 与 glm-5.3; 日期前的横线保留。
//
// 规整只用于比较, 两侧都要规整后再比; 不要把结果当成模型名发往上游。
func Canonical(name string) string {
	s := strings.ToLower(strings.TrimSpace(name))
	s = strings.NewReplacer("_", "-", " ", "-").Replace(s)
	out := make([]byte, 0, len(s))
	for i := 0; i < len(s); i++ {
		c := s[i]
		if (c == '-' || c == '.') && i > 0 && i+1 < len(s) {
			prev, next := s[i-1], s[i+1]
			if isDigit(prev) && isDigit(next) && digitsBefore(s, i) <= 2 && digitsAfter(s, i) <= 2 {
				out = append(out, '.')
				continue
			}
			if c == '-' && isLetter(prev) && isDigit(next) && digitsAfter(s, i) <= 2 {
				continue
			}
		}
		out = append(out, c)
	}
	return string(out)
}

// Segments 把规整后的模型名按非字母数字与点号的字符切段, 供"标准名出现在任意前后缀之间"的分段匹配使用。
func Segments(canonical string) []string {
	return strings.FieldsFunc(canonical, func(r rune) bool {
		return (r < 'a' || r > 'z') && (r < '0' || r > '9') && r != '.'
	})
}

func isDigit(c byte) bool  { return c >= '0' && c <= '9' }
func isLetter(c byte) bool { return c >= 'a' && c <= 'z' }

// digitsBefore 返回位置 i 之前紧邻的连续数字个数。
func digitsBefore(s string, i int) int {
	n := 0
	for j := i - 1; j >= 0 && isDigit(s[j]); j-- {
		n++
	}
	return n
}

// digitsAfter 返回位置 i 之后紧邻的连续数字个数。
func digitsAfter(s string, i int) int {
	n := 0
	for j := i + 1; j < len(s) && isDigit(s[j]); j++ {
		n++
	}
	return n
}
