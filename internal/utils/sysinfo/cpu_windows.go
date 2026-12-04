//go:build windows

package sysinfo

import (
	"syscall"
	"time"
)

// processCPUTime 返回本进程累计占用的用户态与内核态 CPU 时间。
func processCPUTime() (time.Duration, bool) {
	handle, err := syscall.GetCurrentProcess()
	if err != nil {
		return 0, false
	}
	var creation, exit, kernel, user syscall.Filetime
	if err := syscall.GetProcessTimes(handle, &creation, &exit, &kernel, &user); err != nil {
		return 0, false
	}
	// FILETIME 以 100 纳秒为单位, 高低两个 32 位拼成一个计数。
	ticks := func(ft syscall.Filetime) int64 { return int64(ft.HighDateTime)<<32 | int64(ft.LowDateTime) }
	return time.Duration((ticks(kernel) + ticks(user)) * 100), true
}
