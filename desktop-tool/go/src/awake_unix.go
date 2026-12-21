//go:build !windows

package src

import (
	"io"
	"os/exec"
	"runtime"
)

func KeepAwake() func() {
	if runtime.GOOS == "darwin" {
		cmd := exec.Command("caffeinate", "-di")
		if err := cmd.Start(); err != nil {
			warning.Print(err)
			return func() {}
		}
		Info.Println("System sleep is being prevented during this execution.")
		return func() { cmd.Process.Kill(); cmd.Wait() }
	}
	cmd := exec.Command("systemd-inhibit", "--what=sleep:idle", "--who=MPC Autofill", "--why=Processing cards", "cat")
	input, err := cmd.StdinPipe()
	if err != nil {
		warning.Print(err)
		return func() {}
	}
	output, err := cmd.StdoutPipe()
	if err == nil {
		err = cmd.Start()
	}
	if err != nil {
		input.Close()
		warning.Print(err)
		return func() {}
	}
	// cat echoes only once systemd-inhibit has acquired the lock.
	if _, err = input.Write([]byte{1}); err == nil {
		_, err = io.ReadFull(output, make([]byte, 1))
	}
	if err != nil {
		warning.Print("Could not prevent system sleep.")
	} else {
		Info.Println("System sleep is being prevented during this execution.")
	}
	return func() { input.Close(); cmd.Wait() }
}
