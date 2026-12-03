package conf

const (
	// APP_NAME 是内部标识: 环境变量前缀 OCTOPUS_ 与新生成 API Key 的 sk-octopus- 前缀都由它派生, 改动会让已有部署的配置失效。
	APP_NAME = "octopus"
	// APP_DISPLAY_NAME 与 APP_BINARY 是对外展示的项目名与可执行文件名。
	APP_DISPLAY_NAME = "SproutModelAPI"
	APP_BINARY       = "sproutmodelapi"
	APP_DESC         = "萌芽中转网关 - LLM API relay gateway"
)
