package src

import (
	"runtime"
	"syscall"
)

func KeepAwake() func() {
	runtime.LockOSThread()
	setState := syscall.NewLazyDLL("kernel32.dll").NewProc("SetThreadExecutionState")
	if state, _, err := setState.Call(0x80000003); state == 0 {
		warning.Print(err)
	} else {
		Info.Println("System sleep is being prevented during this execution.")
	}
	return func() { setState.Call(0x80000000); runtime.UnlockOSThread() }
}
