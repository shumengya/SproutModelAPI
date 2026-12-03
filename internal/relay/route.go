package relay

import (
	"maps"
	"sort"
	"sync"
	"time"

	"github.com/bestruirui/octopus/internal/model"
)

// RouteCooldown 是一个候选授权的冷却记录; 带上渠道 ID 使界面无需再按授权回查渠道即可标注冷却中的渠道。
type RouteCooldown struct {
	ChannelID int   `json:"channel_id"` // 授权所属渠道 ID。
	Until     int64 `json:"until"`      // 冷却截止 Unix 毫秒时间, 已到期的条目由前端按当前时间忽略。
}

// RouteState 是一个分组内一个模型的进程内路由状态, 跨该分组请求该模型的全部请求共享。
// 按模型分开: 同一分组里不同模型的候选集合不同, 当前目标与亲和也就各自独立。
// 同时作为路由流的消息形状与分组读取响应中 runtime 的元素; 内部标志未导出, 不会随消息出到 JSON。
type RouteState struct {
	GroupID          int                   `json:"group_id"`           // 状态所属的分组 ID。
	Model            string                `json:"model"`              // 状态所属的模型名称。
	CurrentGrantID   int                   `json:"current_grant_id"`   // 当前承载请求的授权 ID, 0 表示尚未建立路由。
	CurrentChannelID int                   `json:"current_channel_id"` // 当前授权所属渠道 ID, 供界面直接标注。
	ProbeGrantID     int                   `json:"probe_grant_id"`     // 当前占用恢复探测的授权 ID, 同一路由同时只允许一个授权被探测。
	AffinityUntil    int64                 `json:"affinity_until"`     // 当前路由的亲和截止 Unix 毫秒时间, 0 表示无亲和。
	Cooldowns        map[int]RouteCooldown `json:"cooldowns"`          // 失败授权 ID 对应的冷却记录。

	affinityArmed bool // 当前路由下一次成功后是否开始亲和, 仅故障切换后为真。
}

// routeKey 定位一条路由状态。
type routeKey struct {
	groupID int    // 分组 ID。
	model   string // 请求的模型名称。
}

const routeStreamBuffer = 16 // 单个路由流连接的非阻塞消息缓冲容量。

var (
	routeMu      sync.Mutex                           // routeMu 保护全部路由状态。
	routes       = make(map[routeKey]*RouteState)     // routes 按分组与模型保存路由状态。
	routeStreams = make(map[chan RouteState]struct{}) // 全部路由 SSE 连接。
)

// RouteStatesOf 返回分组内全部模型的实时路由状态, 按模型名定序, 恒为数组。
func RouteStatesOf(groupID int) []RouteState {
	routeMu.Lock()
	defer routeMu.Unlock()

	states := make([]RouteState, 0)
	for key, route := range routes {
		if key.groupID != groupID {
			continue
		}
		states = append(states, snapshotRouteLocked(route))
	}
	sort.Slice(states, func(i, j int) bool { return states[i].Model < states[j].Model })
	return states
}

// RouteStateOf 返回分组内指定模型的实时路由状态, 尚无状态时返回空状态。
func RouteStateOf(groupID int, modelName string) RouteState {
	routeMu.Lock()
	defer routeMu.Unlock()

	route := routes[routeKey{groupID, modelName}]
	if route == nil {
		return RouteState{GroupID: groupID, Model: modelName, Cooldowns: map[int]RouteCooldown{}}
	}
	return snapshotRouteLocked(route)
}

// ResetRouteState 丢弃分组的全部进程内路由状态, 用于分组被删除, 免得其状态永久残留。
func ResetRouteState(groupID int) {
	routeMu.Lock()
	defer routeMu.Unlock()

	for key := range routes {
		if key.groupID == groupID {
			delete(routes, key)
		}
	}
}

// pickRoute 按优先级选择本轮目标, 没有可用候选时返回零值; candidates 已按优先级排列且只含可用候选。
func pickRoute(group model.Group, modelName string, candidates []model.GroupRouteCandidate) model.GroupRouteCandidate {
	routeMu.Lock()
	defer routeMu.Unlock()

	route := routeLocked(group.ID, modelName, candidates)
	now := time.Now().UnixMilli()
	if route.AffinityUntil <= now {
		route.AffinityUntil = 0
	}

	// 亲和期内沿用当前目标, 不提前探测已恢复的高优先级候选。
	if route.CurrentGrantID != 0 && route.AffinityUntil > now {
		return candidateOf(candidates, route.CurrentGrantID)
	}

	for _, candidate := range candidates {
		// 遍历到当前目标说明比它优先级更高的候选都不可选, 沿用当前目标。
		if candidate.GrantID == route.CurrentGrantID {
			break
		}
		cooldown, cooling := route.Cooldowns[candidate.GrantID]
		if cooling && cooldown.Until > now {
			continue
		}
		// 冷却已到期的候选只放行一个探测请求, 避免全部请求同时涌向尚未恢复的上游。
		if cooling {
			if route.ProbeGrantID != 0 {
				continue
			}
			route.ProbeGrantID = candidate.GrantID
			publishRouteLocked(route)
			return candidate
		}
		route.CurrentGrantID = candidate.GrantID
		route.CurrentChannelID = candidate.ChannelID
		publishRouteLocked(route)
		return candidate
	}
	if route.CurrentGrantID != 0 {
		return candidateOf(candidates, route.CurrentGrantID)
	}
	return model.GroupRouteCandidate{}
}

// recordRouteSuccess 上报一轮成功: 结束该候选的冷却与探测占用, 并在故障切换后按配置开始亲和。
func recordRouteSuccess(group model.Group, modelName string, candidate model.GroupRouteCandidate) {
	routeMu.Lock()
	defer routeMu.Unlock()

	route := routes[routeKey{group.ID, modelName}]
	if route == nil {
		return
	}
	now := time.Now().UnixMilli()
	changed := false

	// 探测成功说明该候选已恢复, 解除冷却; 若当前路由不在亲和期内则立即切回它。
	if route.ProbeGrantID == candidate.GrantID {
		route.ProbeGrantID = 0
		delete(route.Cooldowns, candidate.GrantID)
		if route.CurrentGrantID == 0 || route.AffinityUntil <= now {
			route.CurrentGrantID = candidate.GrantID
			route.CurrentChannelID = candidate.ChannelID
			route.AffinityUntil = 0
		}
		changed = true
	}
	// 亲和只在故障切换后的首次成功时开始, 使请求在一段时间内稳定留在备用候选上。
	if route.CurrentGrantID == candidate.GrantID && route.affinityArmed {
		route.affinityArmed = false
		if group.RelayConfig.MemberAffinitySeconds > 0 {
			route.AffinityUntil = now + int64(group.RelayConfig.MemberAffinitySeconds)*1000
			changed = true
		}
	}
	if changed {
		publishRouteLocked(route)
	}
}

// recordRouteFailure 上报一轮失败: 达到配置的总尝试次数后将该候选打入冷却并让出当前路由, 返回是否已冷却。
// failures 为该候选在本请求内包含首次请求的连续失败次数, 由调用方累计。
func recordRouteFailure(group model.Group, modelName string, candidate model.GroupRouteCandidate, failures int) bool {
	routeMu.Lock()
	defer routeMu.Unlock()

	route := routes[routeKey{group.ID, modelName}]
	if route == nil {
		return false
	}
	// 探测请求只有一次机会, 常规候选达到配置的总尝试次数后进入冷却。
	if route.ProbeGrantID != candidate.GrantID && failures < group.RelayConfig.MemberMaxAttempts {
		return false
	}

	now := time.Now().UnixMilli()
	route.Cooldowns[candidate.GrantID] = RouteCooldown{
		ChannelID: candidate.ChannelID,
		Until:     now + int64(group.RelayConfig.MemberCooldownSeconds)*1000,
	}
	if route.ProbeGrantID == candidate.GrantID {
		route.ProbeGrantID = 0
	}
	// 当前路由失败才需要下一个候选开始亲和; 独立探测失败不影响当前路由。
	if route.CurrentGrantID == candidate.GrantID {
		route.CurrentGrantID = 0
		route.CurrentChannelID = 0
		route.AffinityUntil = 0
		route.affinityArmed = true
	}
	publishRouteLocked(route)
	return true
}

// releaseRouteProbe 归还未产生成败结论的探测占用, 用于请求被人工中止或客户端断开。
func releaseRouteProbe(group model.Group, modelName string, grantID int) {
	routeMu.Lock()
	defer routeMu.Unlock()

	if route := routes[routeKey{group.ID, modelName}]; route != nil && route.ProbeGrantID == grantID {
		route.ProbeGrantID = 0
		publishRouteLocked(route)
	}
}

// routeLocked 取出路由状态并清理已不在候选集合中的残留; 调用方必须持有锁。
func routeLocked(groupID int, modelName string, candidates []model.GroupRouteCandidate) *RouteState {
	key := routeKey{groupID, modelName}
	route := routes[key]
	if route == nil {
		route = &RouteState{GroupID: groupID, Model: modelName, Cooldowns: make(map[int]RouteCooldown)}
		routes[key] = route
	}
	live := make(map[int]bool, len(candidates))
	for _, candidate := range candidates {
		live[candidate.GrantID] = true
	}
	for grantID := range route.Cooldowns {
		if !live[grantID] {
			delete(route.Cooldowns, grantID)
		}
	}
	if route.ProbeGrantID != 0 && !live[route.ProbeGrantID] {
		route.ProbeGrantID = 0
	}
	if route.CurrentGrantID != 0 && !live[route.CurrentGrantID] {
		route.CurrentGrantID = 0
		route.CurrentChannelID = 0
		route.AffinityUntil = 0
		route.affinityArmed = false
	}
	return route
}

// candidateOf 返回指定授权的候选, 不存在时返回零值。
func candidateOf(candidates []model.GroupRouteCandidate, grantID int) model.GroupRouteCandidate {
	for _, candidate := range candidates {
		if candidate.GrantID == grantID {
			return candidate
		}
	}
	return model.GroupRouteCandidate{}
}

// snapshotRouteLocked 复制一份路由状态, 冷却表按值复制以免消费方读到后续变更; 调用方必须持有锁。
func snapshotRouteLocked(route *RouteState) RouteState {
	state := *route
	state.Cooldowns = maps.Clone(route.Cooldowns)
	return state
}

// publishRouteLocked 非阻塞发布路由状态, 连接拥塞时关闭它并交给客户端重连获取全量快照; 调用方必须持有锁。
func publishRouteLocked(route *RouteState) {
	message := snapshotRouteLocked(route)
	for stream := range routeStreams {
		select {
		case stream <- message:
		default:
			delete(routeStreams, stream)
			close(stream)
		}
	}
}

// OpenRouteStream 注册路由流连接, 返回后续增量通道。
// 不返回快照: 分组读取接口已随分组带回当前路由状态, 连接只负责增量。
func OpenRouteStream() chan RouteState {
	routeMu.Lock()
	defer routeMu.Unlock()

	stream := make(chan RouteState, routeStreamBuffer)
	routeStreams[stream] = struct{}{}
	return stream
}

// CloseRouteStream 注销并关闭指定路由流连接。
func CloseRouteStream(stream chan RouteState) {
	routeMu.Lock()
	defer routeMu.Unlock()

	if _, exists := routeStreams[stream]; exists {
		delete(routeStreams, stream)
		close(stream)
	}
}
