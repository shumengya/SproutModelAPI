// Package sysinfo 采集本进程的运行指标: CPU 占用, 内存与协程数, 供首页展示。
package sysinfo

import (
	"runtime"
	"sync"
	"time"
)

// Snapshot 是一次采集的进程指标。
type Snapshot struct {
	CPUPercent    float64 `json:"cpu_percent"`    // 本进程占整机 CPU 的百分比 (0~100), 按距上次采集的增量计算。
	NumCPU        int     `json:"num_cpu"`        // 逻辑 CPU 数。
	MemorySys     uint64  `json:"memory_sys"`     // Go 运行时向系统申请的内存 (字节), 接近进程常驻内存。
	MemoryHeap    uint64  `json:"memory_heap"`    // 堆上仍在使用的内存 (字节)。
	Goroutines    int     `json:"goroutines"`     // 当前协程数。
	NumGC         uint32  `json:"num_gc"`         // 启动以来的 GC 次数。
	UptimeSeconds int64   `json:"uptime_seconds"` // 进程已运行的秒数。
}

var (
	startedAt = time.Now()

	mu          sync.Mutex
	lastWall    time.Time     // 上次计算 CPU 占用时的时刻。
	lastCPU     time.Duration // 上次计算时进程累计的 CPU 时间。
	lastPercent float64       // 上次算出的占用, 两次采集间隔太短时直接复用。
)

// minSampleInterval 以内的重复采集复用上次的 CPU 占用: 间隔太短时增量噪声很大。
const minSampleInterval = time.Second

// Collect 采集当前进程指标。首次调用时 CPU 占用取启动以来的平均值。
func Collect() Snapshot {
	var mem runtime.MemStats
	runtime.ReadMemStats(&mem)
	now := time.Now()
	return Snapshot{
		CPUPercent:    cpuPercent(now),
		NumCPU:        runtime.NumCPU(),
		MemorySys:     mem.Sys,
		MemoryHeap:    mem.HeapAlloc,
		Goroutines:    runtime.NumGoroutine(),
		NumGC:         mem.NumGC,
		UptimeSeconds: int64(now.Sub(startedAt).Seconds()),
	}
}

func cpuPercent(now time.Time) float64 {
	cpu, ok := processCPUTime()
	if !ok {
		return -1
	}
	mu.Lock()
	defer mu.Unlock()
	if !lastWall.IsZero() && now.Sub(lastWall) < minSampleInterval {
		return lastPercent
	}
	fromWall, fromCPU := lastWall, lastCPU
	if fromWall.IsZero() {
		fromWall, fromCPU = startedAt, 0
	}
	elapsed := now.Sub(fromWall)
	if elapsed > 0 {
		lastPercent = float64(cpu-fromCPU) / float64(elapsed) / float64(runtime.NumCPU()) * 100
	}
	lastWall, lastCPU = now, cpu
	return lastPercent
}
