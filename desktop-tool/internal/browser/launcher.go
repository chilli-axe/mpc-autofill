package browser

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"runtime"
	"time"
)

func Launch(ctx context.Context, name, binary string) (*Browser, error) {
	var err error
	if name == "safari" {
		if runtime.GOOS != "darwin" {
			return nil, errors.New("Safari requires macOS")
		}
	} else if binary == "" {
		binary, err = browserPath(name)
		if err != nil {
			return nil, err
		}
	}
	executable, err := os.Executable()
	if err != nil {
		return nil, err
	}
	host := exec.Command(executable, browserHostFlag, name, binary)
	host.SysProcAttr = detachedProcess()
	stop, err := host.StdinPipe()
	if err != nil {
		return nil, err
	}
	out, err := host.StdoutPipe()
	if err != nil {
		return nil, err
	}
	if err = host.Start(); err != nil {
		return nil, err
	}
	b := &Browser{stop: stop, Done: make(chan struct{})}
	var result browserStartup
	err = json.NewDecoder(out).Decode(&result)
	go func() { host.Wait(); close(b.Done) }()
	if err != nil {
		return nil, fmt.Errorf("starting browser host: %w", err)
	}
	if result.Error != "" {
		return nil, errors.New(result.Error)
	}
	switch name {
	case "safari":
		b.Session = &Safari{endpoint: result.SafariEndpoint}
	case "firefox":
		b.Session = &firefox{}
	default:
		b.Session = &Chromium{}
	}
	b.Profile = result.Profile
	startup, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	if err = b.startSession(startup); err != nil {
		b.Close()
		return nil, fmt.Errorf("starting %s: %w", name, err)
	}
	return b, nil
}

var errNotReady = errors.New("browser is starting")

func (b *Browser) startSession(ctx context.Context) error {
	poll := time.NewTicker(100 * time.Millisecond)
	defer poll.Stop()
	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-b.Done:
			return fmt.Errorf("browser exited before opening a tab")
		case <-poll.C:
		}
		err := b.connect(ctx, b.Profile)
		if !errors.Is(err, os.ErrNotExist) && !errors.Is(err, errNotReady) {
			return err
		}
	}
}
