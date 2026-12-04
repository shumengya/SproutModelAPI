package op

import (
	"context"
	"errors"
	"fmt"
	"maps"
	"slices"
	"sync"
	"time"

	"github.com/bestruirui/octopus/internal/db"
	"github.com/bestruirui/octopus/internal/model"
	"github.com/bestruirui/octopus/internal/utils/cache"
	"github.com/charmbracelet/log"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var statsDailyCache model.StatsDaily
var statsDailyCacheLock sync.RWMutex

var statsTotalCache model.StatsTotal
var statsTotalCacheLock sync.RWMutex

var statsHourlyCache [24]model.StatsHourly
var statsHourlyCacheLock sync.RWMutex

var channelStatsNeedUpdate = make(map[int]struct{}) // 等待持久化的渠道 ID。
var channelStatsNeedUpdateLock sync.Mutex           // 保护渠道统计累加和待写集合。

var channelModelStatsNeedUpdate = make(map[int]struct{}) // 等待持久化的渠道模型 ID。
var channelModelStatsNeedUpdateLock sync.Mutex           // 保护渠道模型统计累加和待写集合。

var channelKeyStatsNeedUpdate = make(map[int]struct{}) // 等待持久化的渠道凭据 ID。
var channelKeyStatsNeedUpdateLock sync.Mutex           // 保护渠道凭据统计累加和待写集合。

var statsHourCache model.StatsHour // 当前小时的累计, 跨小时时先落库再换新。
var statsHourCacheLock sync.Mutex

// 各渠道今天的累计; 只有当天, 跨日时先把前一天整份落库再清空。
var channelDailyCache = make(map[int]model.StatsMetrics)
var channelDailyDate string
var channelDailyLock sync.Mutex

// statsHourRetention 是按小时统计的保留时长, 界面最多取近 7 天, 多留些余量。
const statsHourRetention = 31 * 24 * time.Hour

var statsAPIKeyCache = cache.New[int, model.StatsAPIKey](16)
var statsAPIKeyCacheNeedUpdate = make(map[int]struct{})
var statsAPIKeyCacheNeedUpdateLock sync.Mutex

func StatsSaveDBTask() {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	log.Debugf("stats save db task started")
	startTime := time.Now()
	defer func() {
		log.Debugf("stats save db task finished, save time: %s", time.Since(startTime))
	}()
	if err := StatsSaveDB(ctx); err != nil {
		log.Errorf("stats save db error: %v", err)
		return
	}
}

func StatsSaveDB(ctx context.Context) error {
	statsTotalCacheLock.RLock()
	totalSnap := statsTotalCache
	statsTotalCacheLock.RUnlock()
	if totalSnap.ID == 0 {
		totalSnap.ID = 1
	}

	statsDailyCacheLock.RLock()
	dailySnap := statsDailyCache
	statsDailyCacheLock.RUnlock()

	statsHourlyCacheLock.RLock()
	hourlyAll := statsHourlyCache
	statsHourlyCacheLock.RUnlock()

	channelIDs := drainDirtySet(&channelStatsNeedUpdateLock, channelStatsNeedUpdate)
	modelIDs := drainDirtySet(&channelModelStatsNeedUpdateLock, channelModelStatsNeedUpdate)
	keyIDs := drainDirtySet(&channelKeyStatsNeedUpdateLock, channelKeyStatsNeedUpdate)
	apiKeyIDs := drainDirtySet(&statsAPIKeyCacheNeedUpdateLock, statsAPIKeyCacheNeedUpdate)

	if err := persistStatsSnapshots(ctx, totalSnap, dailySnap, hourlyAll, channelIDs, modelIDs, keyIDs, apiKeyIDs); err != nil {
		restoreStatsDirty(channelIDs, modelIDs, keyIDs, apiKeyIDs)
		return err
	}
	statsHourCacheLock.Lock()
	hourSnap := statsHourCache
	statsHourCacheLock.Unlock()
	if hourSnap.Hour != 0 {
		if err := db.GetDB().WithContext(ctx).Save(&hourSnap).Error; err != nil {
			return err
		}
	}
	date, daily := channelDailySnapshot()
	return saveChannelDaily(ctx, date, daily)
}

// channelDailySnapshot 复制一份各渠道今天的累计, 落库不持锁。
func channelDailySnapshot() (string, map[int]model.StatsMetrics) {
	channelDailyLock.Lock()
	defer channelDailyLock.Unlock()
	return channelDailyDate, maps.Clone(channelDailyCache)
}

// saveChannelDaily 按 (渠道, 日期) 写入整份当日累计, 已有行整行覆盖。
func saveChannelDaily(ctx context.Context, date string, daily map[int]model.StatsMetrics) error {
	if date == "" || len(daily) == 0 {
		return nil
	}
	rows := make([]model.StatsChannelDaily, 0, len(daily))
	for channelID, metrics := range daily {
		rows = append(rows, model.StatsChannelDaily{ChannelID: channelID, Date: date, StatsMetrics: metrics})
	}
	return db.GetDB().WithContext(ctx).Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "channel_id"}, {Name: "date"}},
		UpdateAll: true,
	}).Create(&rows).Error
}

// drainDirtySet 取出并清空一个待写集合。
func drainDirtySet(lock *sync.Mutex, set map[int]struct{}) []int {
	lock.Lock()
	defer lock.Unlock()
	ids := make([]int, 0, len(set))
	for id := range set {
		ids = append(ids, id)
		delete(set, id)
	}
	return ids
}

// restoreDirtySet 把一批主键放回待写集合, 用于持久化失败后重试。
func restoreDirtySet(lock *sync.Mutex, set map[int]struct{}, ids []int) {
	lock.Lock()
	defer lock.Unlock()
	for _, id := range ids {
		set[id] = struct{}{}
	}
}

// restoreStatsDirty 在统计持久化失败后恢复本批待写标记。
func restoreStatsDirty(channelIDs, modelIDs, keyIDs, apiKeyIDs []int) {
	restoreDirtySet(&channelStatsNeedUpdateLock, channelStatsNeedUpdate, channelIDs)
	restoreDirtySet(&channelModelStatsNeedUpdateLock, channelModelStatsNeedUpdate, modelIDs)
	restoreDirtySet(&channelKeyStatsNeedUpdateLock, channelKeyStatsNeedUpdate, keyIDs)
	restoreDirtySet(&statsAPIKeyCacheNeedUpdateLock, statsAPIKeyCacheNeedUpdate, apiKeyIDs)
}

func persistStatsSnapshots(
	ctx context.Context,
	totalSnap model.StatsTotal,
	dailySnap model.StatsDaily,
	hourlyAll [24]model.StatsHourly,
	channelIDs []int,
	modelIDs []int,
	keyIDs []int,
	apiKeyIDs []int,
) error {
	dbConn := db.GetDB().WithContext(ctx)

	if result := dbConn.Save(&totalSnap); result.Error != nil {
		return result.Error
	}
	if result := dbConn.Save(&dailySnap); result.Error != nil {
		return result.Error
	}

	todayDate := time.Now().Format("20060102")
	hourlyStats := make([]model.StatsHourly, 0, 24)
	for hour := 0; hour < 24; hour++ {
		if hourlyAll[hour].Date == todayDate {
			hourlyStats = append(hourlyStats, hourlyAll[hour])
		}
	}
	if len(hourlyStats) > 0 {
		if result := dbConn.Clauses(clause.OnConflict{
			Columns:   []clause.Column{{Name: "hour"}},
			UpdateAll: true,
		}).Create(&hourlyStats); result.Error != nil {
			return result.Error
		}
	}

	for _, id := range channelIDs {
		channel, ok := channelCache.Get(id)
		if !ok {
			continue
		}
		if result := dbConn.Model(&model.Channel{}).
			Where("id = ?", channel.ID).
			Select(append(slices.Clone(model.StatsMetricsColumns), "last_used_at")).
			Updates(&channel); result.Error != nil {
			return result.Error
		}
	}

	for _, id := range modelIDs {
		channelModel, ok := channelModelCache.Get(id)
		if !ok {
			continue
		}
		if result := dbConn.Model(&model.ChannelModel{}).
			Where("id = ?", channelModel.ID).
			Select(model.StatsMetricsColumns).
			Updates(&channelModel); result.Error != nil {
			return result.Error
		}
	}

	for _, id := range keyIDs {
		channelKey, ok := channelKeyCache.Get(id)
		if !ok {
			continue
		}
		if result := dbConn.Model(&model.ChannelKey{}).
			Where("id = ?", channelKey.ID).
			Select(model.StatsMetricsColumns).
			Updates(&channelKey); result.Error != nil {
			return result.Error
		}
	}

	for _, id := range apiKeyIDs {
		ak, ok := statsAPIKeyCache.Get(id)
		if !ok {
			continue
		}
		if result := dbConn.Save(&ak); result.Error != nil {
			return result.Error
		}
	}

	return nil
}

func statsSaveDBWithDailyOverride(ctx context.Context, dailyOverride model.StatsDaily) error {
	statsTotalCacheLock.RLock()
	totalSnap := statsTotalCache
	statsTotalCacheLock.RUnlock()
	if totalSnap.ID == 0 {
		totalSnap.ID = 1
	}

	statsHourlyCacheLock.RLock()
	hourlyAll := statsHourlyCache
	statsHourlyCacheLock.RUnlock()

	channelIDs := drainDirtySet(&channelStatsNeedUpdateLock, channelStatsNeedUpdate)
	modelIDs := drainDirtySet(&channelModelStatsNeedUpdateLock, channelModelStatsNeedUpdate)
	keyIDs := drainDirtySet(&channelKeyStatsNeedUpdateLock, channelKeyStatsNeedUpdate)
	apiKeyIDs := drainDirtySet(&statsAPIKeyCacheNeedUpdateLock, statsAPIKeyCacheNeedUpdate)

	if err := persistStatsSnapshots(ctx, totalSnap, dailyOverride, hourlyAll, channelIDs, modelIDs, keyIDs, apiKeyIDs); err != nil {
		restoreStatsDirty(channelIDs, modelIDs, keyIDs, apiKeyIDs)
		return err
	}
	return nil
}

func StatsDailyUpdate(ctx context.Context, metrics model.StatsMetrics) error {
	today := time.Now().Format("20060102")

	statsDailyCacheLock.Lock()
	if statsDailyCache.Date == today {
		statsDailyCache.StatsMetrics.Add(metrics)
		statsDailyCacheLock.Unlock()
		return nil
	}

	prevDaily := statsDailyCache
	statsDailyCache = model.StatsDaily{Date: today}
	statsDailyCache.StatsMetrics.Add(metrics)
	statsDailyCacheLock.Unlock()

	return statsSaveDBWithDailyOverride(ctx, prevDaily)
}

func StatsTotalUpdate(metrics model.StatsMetrics) error {
	statsTotalCacheLock.Lock()
	defer statsTotalCacheLock.Unlock()
	if statsTotalCache.ID == 0 {
		statsTotalCache.ID = 1
	}
	statsTotalCache.StatsMetrics.Add(metrics)
	return nil
}

func StatsHourlyUpdate(metrics model.StatsMetrics) error {
	now := time.Now()
	nowHour := now.Hour()
	todayDate := time.Now().Format("20060102")

	statsHourlyCacheLock.Lock()
	defer statsHourlyCacheLock.Unlock()

	if statsHourlyCache[nowHour].Date != todayDate {
		statsHourlyCache[nowHour] = model.StatsHourly{
			Hour: nowHour,
			Date: todayDate,
		}
	}

	statsHourlyCache[nowHour].StatsMetrics.Add(metrics)
	return nil
}

// hourStart 返回 t 所在本地整点的 Unix 秒。
func hourStart(t time.Time) int64 {
	return time.Date(t.Year(), t.Month(), t.Day(), t.Hour(), 0, 0, 0, t.Location()).Unix()
}

// StatsHourUpdate 累加当前小时的请求级统计; 跨入新的小时时先把上一小时落库, 顺带清理过期的小时统计。
func StatsHourUpdate(ctx context.Context, metrics model.StatsMetrics) error {
	now := time.Now()
	current := hourStart(now)

	statsHourCacheLock.Lock()
	if statsHourCache.Hour == current {
		statsHourCache.StatsMetrics.Add(metrics)
		statsHourCacheLock.Unlock()
		return nil
	}
	prev := statsHourCache
	statsHourCache = model.StatsHour{Hour: current}
	statsHourCache.StatsMetrics.Add(metrics)
	statsHourCacheLock.Unlock()

	dbConn := db.GetDB().WithContext(ctx)
	if prev.Hour != 0 {
		if err := dbConn.Save(&prev).Error; err != nil {
			return err
		}
	}
	return dbConn.Where("hour < ?", now.Add(-statsHourRetention).Unix()).Delete(&model.StatsHour{}).Error
}

// StatsHoursSince 返回 since (Unix 秒) 及之后各小时的统计, 当前小时取内存中的最新值。
func StatsHoursSince(ctx context.Context, since int64) ([]model.StatsHour, error) {
	var hours []model.StatsHour
	if err := db.GetDB().WithContext(ctx).Where("hour >= ?", since).Order("hour").Find(&hours).Error; err != nil {
		return nil, err
	}
	statsHourCacheLock.Lock()
	current := statsHourCache
	statsHourCacheLock.Unlock()
	if current.Hour == 0 || current.Hour < since {
		return hours, nil
	}
	if n := len(hours); n > 0 && hours[n-1].Hour == current.Hour {
		hours[n-1] = current
	} else {
		hours = append(hours, current)
	}
	return hours, nil
}

// channelDailyAdd 累加渠道今天的统计; 跨日时把前一天整份落库后从零开始。
// 调用方持有 channelStatsNeedUpdateLock, 落库会拖住其他渠道统计的写入, 但一天只发生一次。
func channelDailyAdd(channelID int, metrics model.StatsMetrics) {
	today := time.Now().Format("20060102")
	channelDailyLock.Lock()
	if channelDailyDate == today {
		current := channelDailyCache[channelID]
		current.Add(metrics)
		channelDailyCache[channelID] = current
		channelDailyLock.Unlock()
		return
	}
	prevDate, prev := channelDailyDate, channelDailyCache
	channelDailyDate = today
	channelDailyCache = map[int]model.StatsMetrics{channelID: metrics}
	channelDailyLock.Unlock()

	if err := saveChannelDaily(context.Background(), prevDate, prev); err != nil {
		log.Warnf("save channel daily stats of %s: %v", prevDate, err)
	}
}

// ChannelTodayStats 返回各渠道今天的统计; 今天还没有请求的渠道不在其中。
func ChannelTodayStats() map[int]model.StatsMetrics {
	date, daily := channelDailySnapshot()
	if date != time.Now().Format("20060102") {
		return map[int]model.StatsMetrics{}
	}
	return daily
}

// ChannelDailySince 返回指定渠道 since (20060102) 及之后的每日统计, 今天取内存中的最新值。
func ChannelDailySince(ctx context.Context, channelID int, since string) ([]model.StatsChannelDaily, error) {
	var days []model.StatsChannelDaily
	if err := db.GetDB().WithContext(ctx).Where("channel_id = ? AND date >= ?", channelID, since).Order("date").Find(&days).Error; err != nil {
		return nil, err
	}
	today := time.Now().Format("20060102")
	metrics, ok := ChannelTodayStats()[channelID]
	if !ok {
		return days, nil
	}
	todayRow := model.StatsChannelDaily{ChannelID: channelID, Date: today, StatsMetrics: metrics}
	if n := len(days); n > 0 && days[n-1].Date == today {
		days[n-1] = todayRow
	} else {
		days = append(days, todayRow)
	}
	return days, nil
}

// ChannelModelStatsUpdate 累加渠道模型统计并标记对应模型待持久化。
func ChannelModelStatsUpdate(channelModelID int, metrics model.StatsMetrics) error {
	channelModelStatsNeedUpdateLock.Lock()
	defer channelModelStatsNeedUpdateLock.Unlock()
	channelModel, ok := channelModelCache.Get(channelModelID)
	if !ok {
		return nil
	}
	channelModel.StatsMetrics.Add(metrics)
	channelModelCache.Set(channelModelID, channelModel)
	channelModelStatsNeedUpdate[channelModelID] = struct{}{}
	return nil
}

// ChannelKeyStatsUpdate 累加渠道凭据统计并标记对应凭据待持久化。
func ChannelKeyStatsUpdate(channelKeyID int, metrics model.StatsMetrics) error {
	channelKeyStatsNeedUpdateLock.Lock()
	defer channelKeyStatsNeedUpdateLock.Unlock()
	channelKey, ok := channelKeyCache.Get(channelKeyID)
	if !ok {
		return nil
	}
	channelKey.StatsMetrics.Add(metrics)
	channelKeyCache.Set(channelKeyID, channelKey)
	channelKeyStatsNeedUpdate[channelKeyID] = struct{}{}
	return nil
}

// ChannelStatsUpdate 累加渠道统计并标记对应渠道待持久化。
func ChannelStatsUpdate(channelID int, metrics model.StatsMetrics) error {
	channelStatsNeedUpdateLock.Lock()
	defer channelStatsNeedUpdateLock.Unlock()
	channel, ok := channelCache.Get(channelID)
	if !ok {
		return nil
	}
	channel.StatsMetrics.Add(metrics)
	channel.LastUsedAt = time.Now().Unix()
	channelCache.Set(channelID, channel)
	channelStatsNeedUpdate[channelID] = struct{}{}
	channelDailyAdd(channelID, metrics)
	return nil
}

func StatsAPIKeyUpdate(apiKeyID int, metrics model.StatsMetrics) error {
	statsAPIKeyCacheNeedUpdateLock.Lock()
	defer statsAPIKeyCacheNeedUpdateLock.Unlock()
	apiKeyCache, ok := statsAPIKeyCache.Get(apiKeyID)
	if !ok {
		apiKeyCache = model.StatsAPIKey{
			APIKeyID: apiKeyID,
		}
	}
	apiKeyCache.StatsMetrics.Add(metrics)
	statsAPIKeyCache.Set(apiKeyID, apiKeyCache)
	statsAPIKeyCacheNeedUpdate[apiKeyID] = struct{}{}
	return nil
}

func StatsAPIKeyDel(id int) error {
	statsAPIKeyCacheNeedUpdateLock.Lock()
	if _, ok := statsAPIKeyCache.Get(id); !ok {
		statsAPIKeyCacheNeedUpdateLock.Unlock()
		return nil
	}
	statsAPIKeyCache.Del(id)
	delete(statsAPIKeyCacheNeedUpdate, id)
	statsAPIKeyCacheNeedUpdateLock.Unlock()
	return db.GetDB().Delete(&model.StatsAPIKey{}, id).Error
}

func StatsTotalGet() model.StatsTotal {
	statsTotalCacheLock.RLock()
	defer statsTotalCacheLock.RUnlock()
	return statsTotalCache
}

func StatsAPIKeyGet(id int) model.StatsAPIKey {
	if stats, ok := statsAPIKeyCache.Get(id); ok {
		return stats
	}
	statsAPIKeyCacheNeedUpdateLock.Lock()
	defer statsAPIKeyCacheNeedUpdateLock.Unlock()
	stats, ok := statsAPIKeyCache.Get(id)
	if !ok {
		tmp := model.StatsAPIKey{
			APIKeyID: id,
		}
		statsAPIKeyCache.Set(id, tmp)
		statsAPIKeyCacheNeedUpdate[id] = struct{}{}
		return tmp
	}
	return stats
}

func StatsAPIKeyList() []model.StatsAPIKey {
	apiKeys := make([]model.StatsAPIKey, 0, statsAPIKeyCache.Len())
	for _, v := range statsAPIKeyCache.GetAll() {
		apiKeys = append(apiKeys, v)
	}
	return apiKeys
}

func StatsHourlyGet() []model.StatsHourly {
	now := time.Now()
	currentHour := now.Hour()
	todayDate := time.Now().Format("20060102")

	statsHourlyCacheLock.RLock()
	defer statsHourlyCacheLock.RUnlock()

	result := make([]model.StatsHourly, 0, currentHour+1)

	for hour := 0; hour <= currentHour; hour++ {
		if statsHourlyCache[hour].Date == todayDate {
			result = append(result, statsHourlyCache[hour])
		} else {
			result = append(result, model.StatsHourly{
				Hour: hour,
				Date: todayDate,
			})
		}
	}

	return result
}

// StatsGetDaily 返回 since 当天及其之后的每日统计, since 为 20060102 格式。
// 只取窗口内的数据: 界面上的热力图与趋势图都有固定跨度, 全量返回会随运行时长无界增长。
func StatsGetDaily(ctx context.Context, since string) ([]model.StatsDaily, error) {
	var statsDaily []model.StatsDaily
	result := db.GetDB().WithContext(ctx).Where("date >= ?", since).Order("date").Find(&statsDaily)
	if result.Error != nil {
		return nil, result.Error
	}
	// 库里的今天要等下一次定时落库才更新, 用内存里的最新值替换, 否则今天的数字会滞后几分钟。
	statsDailyCacheLock.RLock()
	today := statsDailyCache
	statsDailyCacheLock.RUnlock()
	if today.Date == "" || today.Date < since {
		return statsDaily, nil
	}
	if n := len(statsDaily); n > 0 && statsDaily[n-1].Date == today.Date {
		statsDaily[n-1] = today
	} else {
		statsDaily = append(statsDaily, today)
	}
	return statsDaily, nil
}

func statsRefreshCache(ctx context.Context) error {
	dbConn := db.GetDB().WithContext(ctx)
	today := time.Now().Format("20060102")

	var loadedDaily model.StatsDaily
	result := dbConn.Last(&loadedDaily)
	if result.Error != nil && !errors.Is(result.Error, gorm.ErrRecordNotFound) {
		return fmt.Errorf("failed to get daily stats: %v", result.Error)
	}
	if result.RowsAffected == 0 || loadedDaily.Date != today {
		loadedDaily = model.StatsDaily{Date: today}
	}

	var loadedTotal model.StatsTotal
	result = dbConn.First(&loadedTotal)
	if result.Error != nil && !errors.Is(result.Error, gorm.ErrRecordNotFound) {
		return fmt.Errorf("failed to get total stats: %v", result.Error)
	}
	if result.RowsAffected == 0 {
		loadedTotal = model.StatsTotal{ID: 1}
	} else if loadedTotal.ID == 0 {
		loadedTotal.ID = 1
	}

	var loadedHourly []model.StatsHourly
	result = dbConn.Find(&loadedHourly)
	if result.Error != nil {
		return fmt.Errorf("failed to get hourly stats: %v", result.Error)
	}

	statsDailyCacheLock.Lock()
	statsDailyCache = loadedDaily
	statsDailyCacheLock.Unlock()

	statsTotalCacheLock.Lock()
	statsTotalCache = loadedTotal
	statsTotalCacheLock.Unlock()

	var loadedAPIKeys []model.StatsAPIKey
	result = dbConn.Find(&loadedAPIKeys)
	if result.Error != nil {
		return fmt.Errorf("failed to get api key stats: %v", result.Error)
	}

	statsAPIKeyCache.Clear()
	// 就地清空而非重新赋值: drainDirtySet 与 restoreDirtySet 持有该 map 的引用, 换 map 会让它们写到旧对象上。
	statsAPIKeyCacheNeedUpdateLock.Lock()
	clear(statsAPIKeyCacheNeedUpdate)
	statsAPIKeyCacheNeedUpdateLock.Unlock()
	for _, v := range loadedAPIKeys {
		statsAPIKeyCache.Set(v.APIKeyID, v)
	}

	statsHourlyCacheLock.Lock()
	statsHourlyCache = [24]model.StatsHourly{}
	for _, v := range loadedHourly {
		if v.Hour >= 0 && v.Hour < 24 {
			statsHourlyCache[v.Hour] = v
		}
	}
	statsHourlyCacheLock.Unlock()

	if err := seedStatsHours(dbConn, loadedHourly); err != nil {
		return fmt.Errorf("failed to seed hour stats: %v", err)
	}
	current := model.StatsHour{Hour: hourStart(time.Now())}
	if err := dbConn.Where("hour = ?", current.Hour).Limit(1).Find(&current).Error; err != nil {
		return fmt.Errorf("failed to get hour stats: %v", err)
	}
	statsHourCacheLock.Lock()
	statsHourCache = current
	statsHourCacheLock.Unlock()

	var todayChannels []model.StatsChannelDaily
	if err := dbConn.Where("date = ?", today).Find(&todayChannels).Error; err != nil {
		return fmt.Errorf("failed to get channel daily stats: %v", err)
	}
	channelDailyLock.Lock()
	channelDailyDate = today
	channelDailyCache = make(map[int]model.StatsMetrics, len(todayChannels))
	for _, row := range todayChannels {
		channelDailyCache[row.ChannelID] = row.StatsMetrics
	}
	channelDailyLock.Unlock()

	return nil
}

// seedStatsHours 在小时统计表为空时 (刚升级到有此表的版本), 用 24 个钟点槽位里今天与昨天的数据回填,
// 使近 24 小时的趋势升级后立刻有数据。槽位按钟点复用, 只能还原最近 24 小时。
func seedStatsHours(dbConn *gorm.DB, slots []model.StatsHourly) error {
	var count int64
	if err := dbConn.Model(&model.StatsHour{}).Count(&count).Error; err != nil || count > 0 {
		return err
	}
	now := time.Now()
	rows := make([]model.StatsHour, 0, len(slots))
	for _, slot := range slots {
		day, err := time.ParseInLocation("20060102", slot.Date, now.Location())
		if err != nil {
			continue
		}
		start := time.Date(day.Year(), day.Month(), day.Day(), slot.Hour, 0, 0, 0, now.Location())
		if start.After(now) || now.Sub(start) >= 24*time.Hour {
			continue
		}
		rows = append(rows, model.StatsHour{Hour: start.Unix(), StatsMetrics: slot.StatsMetrics})
	}
	if len(rows) == 0 {
		return nil
	}
	return dbConn.Create(&rows).Error
}
