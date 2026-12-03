package modelname

import "testing"

func TestCanonicalEquivalent(t *testing.T) {
	same := [][2]string{
		{"glm-5-3", "glm-5.3"},
		{"glm5.3", "glm-5.3"},
		{"GLM-5.3-Flash", "glm-5.3-flash"},
		{"claude-sonnet-5.5", "claude-sonnet-5-5"},
		{"Claude_Sonnet_5_5", "claude-sonnet-5-5"},
		{"claude-3-5-sonnet", "claude-3.5-sonnet"},
		{"deepseek-v4.1-flash", "deepseek-v4-1-flash"},
	}
	for _, pair := range same {
		if Canonical(pair[0]) != Canonical(pair[1]) {
			t.Errorf("%q and %q should be equivalent: %q vs %q", pair[0], pair[1], Canonical(pair[0]), Canonical(pair[1]))
		}
	}
	different := [][2]string{
		{"glm-5-3", "glm-5"},
		{"glm-5.3", "glm-5.3-flash"},
		{"deepseek-v4-flash", "deepseek-v4.1-flash"},
		{"claude-sonnet-4-5", "claude-sonnet-4"},
		{"gpt-4o", "gpt-4"},
	}
	for _, pair := range different {
		if Canonical(pair[0]) == Canonical(pair[1]) {
			t.Errorf("%q and %q must stay different, both became %q", pair[0], pair[1], Canonical(pair[0]))
		}
	}
}

func TestCanonicalKeepsDatesAndSizes(t *testing.T) {
	cases := map[string]string{
		"claude-sonnet-4-5-20250929": "claude-sonnet4.5-20250929",
		"qwen3-235b-a22b":            "qwen3-235b-a22b",
		"gpt-4o-2024-05-13":          "gpt4o-2024-05.13",
	}
	for in, want := range cases {
		if got := Canonical(in); got != want {
			t.Errorf("Canonical(%q) = %q, want %q", in, got, want)
		}
	}
}
