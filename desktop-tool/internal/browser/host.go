package browser

import (
	"encoding/json"
	"os"
	"os/exec"
	"runtime"
)

const browserHostFlag = "--browser-host"

type browserStartup struct {
	Profile, Error, SafariEndpoint string
}

// The host outlives the CLI so it can remove the signed-in profile after the browser exits.
func RunBrowserHost() bool {
	if len(os.Args) != 4 || os.Args[1] != browserHostFlag {
		return false
	}
	output := json.NewEncoder(os.Stdout)
	if err := hostBrowser(os.Args[2], os.Args[3], output); err != nil {
		output.Encode(browserStartup{Error: err.Error()})
	}
	return true
}

func hostBrowser(name, binary string, output *json.Encoder) error {
	if name == "safari" {
		return hostSafari(output)
	}
	var root string
	if name == "firefox" && runtime.GOOS == "linux" {
		// Snap Firefox has a private /tmp, but can access non-hidden paths in home.
		home, err := os.UserHomeDir()
		if err != nil {
			return err
		}
		root = home
	}
	dir, err := os.MkdirTemp(root, "mpc-autofill-*")
	if err != nil {
		return err
	}
	defer os.RemoveAll(dir)
	args := []string{"--user-data-dir=" + dir, "--remote-debugging-port=0", "--no-first-run", "--no-default-browser-check", "about:blank"}
	if name == "firefox" {
		args = []string{"-no-remote", "-profile", dir, "--remote-debugging-port=0", "about:blank"}
	}
	cmd := exec.Command(binary, args...)
	if err = cmd.Start(); err != nil {
		return err
	}
	if err = output.Encode(browserStartup{Profile: dir}); err != nil {
		cmd.Process.Kill()
	}
	// EOF detaches the CLI. An explicit stop is only needed if graceful shutdown failed.
	go func() {
		if n, _ := os.Stdin.Read(make([]byte, 1)); n > 0 {
			cmd.Process.Kill()
		}
	}()
	cmd.Wait()
	return nil
}
