package relay

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"mime/multipart"
	"strings"

	"github.com/looplj/axonhub/llm"
	"github.com/tidwall/gjson"
	"github.com/tidwall/sjson"
)

// 日志与链路记录里, 超过这个长度的字符串 (base64 图片) 只记长度; 正文不到 redactThreshold 时整段原样记录。
const (
	redactStringLimit = 2048
	redactThreshold   = 64 << 10
)

// imageBody 是图片接口请求体里选路需要的字段。编辑接口可以是 JSON 也可以是 multipart (上传图片文件), 生成接口只有 JSON。
type imageBody struct {
	multipart bool
	boundary  string
	model     string
	stream    bool
	summary   string // 记进日志与链路的请求体: JSON 打码超长字符串, multipart 只列字段与文件大小, 不存图片本身。
}

func parseImageBody(contentType string, body []byte) (imageBody, error) {
	mediaType, params, err := mime.ParseMediaType(contentType)
	if err != nil || mediaType != "multipart/form-data" {
		var meta struct {
			Model  string `json:"model"`
			Stream bool   `json:"stream"`
		}
		if err := json.Unmarshal(body, &meta); err != nil {
			return imageBody{}, fmt.Errorf("invalid json body: %w", err)
		}
		return imageBody{model: meta.Model, stream: meta.Stream, summary: string(redactLargeStrings(body))}, nil
	}
	result := imageBody{multipart: true, boundary: params["boundary"]}
	if result.boundary == "" {
		return imageBody{}, errors.New("multipart body has no boundary")
	}
	lines := []string{"multipart/form-data"}
	reader := multipart.NewReader(bytes.NewReader(body), result.boundary)
	for {
		part, err := reader.NextRawPart()
		if err == io.EOF {
			break
		}
		if err != nil {
			return imageBody{}, fmt.Errorf("invalid multipart body: %w", err)
		}
		data, err := io.ReadAll(part)
		if err != nil {
			return imageBody{}, fmt.Errorf("invalid multipart body: %w", err)
		}
		name := part.FormName()
		if part.FileName() != "" {
			lines = append(lines, fmt.Sprintf("%s: <file %s, %s, %d bytes>", name, part.FileName(), part.Header.Get("Content-Type"), len(data)))
			continue
		}
		value := string(data)
		switch name {
		case "model":
			result.model = value
		case "stream":
			result.stream = value == "true"
		}
		if len(value) > redactStringLimit {
			value = fmt.Sprintf("<%d bytes omitted>", len(value))
		}
		lines = append(lines, name+": "+value)
	}
	result.summary = strings.Join(lines, "\n")
	return result, nil
}

// withModel 返回把模型换成上游名称后的请求体。multipart 按原分隔符逐段重写, 请求的 Content-Type 不用跟着改。
func (b imageBody) withModel(body []byte, upstream string) ([]byte, error) {
	if !b.multipart {
		return sjson.SetBytes(body, "model", upstream)
	}
	var out bytes.Buffer
	writer := multipart.NewWriter(&out)
	if err := writer.SetBoundary(b.boundary); err != nil {
		return nil, err
	}
	reader := multipart.NewReader(bytes.NewReader(body), b.boundary)
	for {
		// NextRawPart 不解码 quoted-printable, 原样搬运各段, 只替换模型字段。
		part, err := reader.NextRawPart()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, err
		}
		dst, err := writer.CreatePart(part.Header)
		if err != nil {
			return nil, err
		}
		if part.FormName() == "model" && part.FileName() == "" {
			_, err = io.WriteString(dst, upstream)
		} else {
			_, err = io.Copy(dst, part)
		}
		if err != nil {
			return nil, err
		}
	}
	if err := writer.Close(); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}

// imageResult 读出图片接口响应里生成的张数与用量; gpt-image 系列按 Token 回用量, 其余模型多半不回。
func imageResult(body []byte) (images int64, usage *llm.Usage) {
	parsed := gjson.ParseBytes(body)
	images = int64(len(parsed.Get("data").Array()))
	if u := parsed.Get("usage"); u.IsObject() {
		usage = &llm.Usage{PromptTokens: u.Get("input_tokens").Int(), CompletionTokens: u.Get("output_tokens").Int(), TotalTokens: u.Get("total_tokens").Int()}
	}
	return images, usage
}

// redactLargeStrings 把 JSON 里的超长字符串 (base64 图片) 换成长度说明, 供日志与链路记录; 正文不大或不是 JSON 时原样返回。
// 一张图的 base64 有几 MB, 原样记录会让日志页保留的 50 条请求占掉几百 MB 内存。
func redactLargeStrings(body []byte) []byte {
	if len(body) < redactThreshold {
		return body
	}
	decoder := json.NewDecoder(bytes.NewReader(body))
	decoder.UseNumber() // 保持数字原样, 否则时间戳之类会被写成科学计数法。
	var value any
	if decoder.Decode(&value) != nil {
		return body
	}
	out, err := json.Marshal(redactValue(value))
	if err != nil {
		return body
	}
	return out
}

func redactValue(value any) any {
	switch v := value.(type) {
	case string:
		if len(v) > redactStringLimit {
			return fmt.Sprintf("<%d bytes omitted>", len(v))
		}
	case []any:
		for i := range v {
			v[i] = redactValue(v[i])
		}
	case map[string]any:
		for key := range v {
			v[key] = redactValue(v[key])
		}
	}
	return value
}
