//go:build !windows

package src

import (
	"os"
	"os/exec"
	"runtime"
)

func KeepAwake() func() {
	cmd := exec.Command("systemd-inhibit", "--what=sleep:idle", "--who=MPC Autofill", "--why=Processing cards", "cat")
	if runtime.GOOS == "darwin" {
		cmd = exec.Command("caffeinate", "-di")
	}
	cmd.Stderr = os.Stderr
	pipe, err := cmd.StdinPipe()
	if err != nil {
		warning.Print(err)
		return func() {}
	}
	if err = cmd.Start(); err != nil {
		pipe.Close()
		warning.Print(err)
		return func() {}
	}
	return func() {
		pipe.Close()
		if runtime.GOOS == "darwin" {
			cmd.Process.Kill()
		}
		cmd.Wait()
	}
}
