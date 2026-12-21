package src

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"
)

var Browsers = []string{"brave", "chrome", "edge", "firefox"}

type browserSession interface {
	connect(context.Context, string) error
	navigate(context.Context, string) error
	state(context.Context) (pageState, error)
	cookies(context.Context) ([]browserCookie, error)
	updateCookie(context.Context, cookieChange) error
	quit()
}

var errNavigation = errors.New("page changed during navigation")

const pageExpression = `({origin:location.origin,ssid:new URL(location.href).searchParams.get("ssid"),logout:Array.from(document.links).some(a=>a.href===location.origin+"/logout.aspx")})`

func DefaultBrowser() string {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		cmd = exec.Command("reg", "query", `HKCU\Software\Microsoft\Windows\Shell\Associations\UrlAssociations\https\UserChoice`, "/v", "ProgId")
	case "darwin":
		cmd = exec.Command("defaults", "read", "com.apple.LaunchServices/com.apple.launchservices.secure", "LSHandlers")
	default:
		cmd = exec.Command("xdg-settings", "get", "default-web-browser")
	}
	out, _ := cmd.Output()
	name := strings.ToLower(string(out))
	if runtime.GOOS == "darwin" {
		for _, entry := range strings.Split(name, "}") {
			if strings.Contains(entry, "https") {
				name = entry
				break
			}
		}
	}
	for _, browser := range Browsers {
		if strings.Contains(name, browser) {
			return browser
		}
	}
	return "chrome"
}

func browserPath(name string) (string, error) {
	var paths []string
	switch runtime.GOOS {
	case "windows":
		suffix := map[string]string{"firefox": `Mozilla Firefox\firefox.exe`, "chrome": `Google\Chrome\Application\chrome.exe`, "brave": `BraveSoftware\Brave-Browser\Application\brave.exe`, "edge": `Microsoft\Edge\Application\msedge.exe`}[name]
		for _, key := range []string{"ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"} {
			if dir := os.Getenv(key); dir != "" {
				paths = append(paths, filepath.Join(dir, suffix))
			}
		}
	case "darwin":
		app := map[string]string{"firefox": "Firefox", "chrome": "Google Chrome", "brave": "Brave Browser", "edge": "Microsoft Edge"}[name]
		executable := app
		if name == "firefox" {
			executable = "firefox"
		}
		for _, dir := range []string{"/Applications", filepath.Join(os.Getenv("HOME"), "Applications")} {
			paths = append(paths, filepath.Join(dir, app+".app", "Contents", "MacOS", executable))
		}
	default:
		paths = map[string][]string{"firefox": {"firefox", "firefox-esr", "/snap/bin/firefox"}, "chrome": {"google-chrome", "google-chrome-stable", "chromium", "chromium-browser"}, "brave": {"brave-browser", "brave"}, "edge": {"microsoft-edge", "microsoft-edge-stable"}}[name]
	}
	for _, path := range paths {
		if binary, err := exec.LookPath(path); err == nil {
			return binary, nil
		}
	}
	return "", fmt.Errorf("cannot find %s, specify --binary-location", name)
}

func openURL(endpoint string) error {
	command := "xdg-open"
	if runtime.GOOS == "darwin" {
		command = "open"
	}
	if runtime.GOOS == "windows" {
		return exec.Command("rundll32", "url.dll,FileProtocolHandler", endpoint).Run()
	}
	return exec.Command(command, endpoint).Run()
}

type browser struct {
	cmd     *exec.Cmd
	profile string
	done    chan struct{}
	browserSession
}

func launchBrowser(ctx context.Context, name, binary string) (*browser, error) {
	var err error
	if binary == "" {
		binary, err = browserPath(name)
		if err != nil {
			return nil, err
		}
	}
	var root string
	if name == "firefox" && runtime.GOOS == "linux" {
		// Snap Firefox has a private /tmp, but can access non-hidden paths in home.
		root, err = os.UserHomeDir()
		if err != nil {
			return nil, err
		}
	}
	dir, err := os.MkdirTemp(root, "mpc-autofill-*")
	if err != nil {
		return nil, err
	}
	args := []string{"--user-data-dir=" + dir, "--remote-debugging-port=0", "--no-first-run", "--no-default-browser-check", "about:blank"}
	var session browserSession = &chromium{}
	if name == "firefox" {
		session = &firefox{}
		args = []string{"-no-remote", "-profile", dir, "--remote-debugging-port=0", "about:blank"}
	}
	cmd := exec.Command(binary, args...)
	if err = cmd.Start(); err != nil {
		os.RemoveAll(dir)
		return nil, err
	}
	b := &browser{browserSession: session, cmd: cmd, profile: dir, done: make(chan struct{})}
	go func() { cmd.Wait(); close(b.done) }()
	startup, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	if err = b.startSession(startup); err != nil {
		b.close()
		return nil, fmt.Errorf("starting %s: %w", name, err)
	}
	return b, nil
}

var errNotReady = errors.New("browser is starting")

func (b *browser) startSession(ctx context.Context) error {
	poll := time.NewTicker(100 * time.Millisecond)
	defer poll.Stop()
	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-b.done:
			return fmt.Errorf("browser exited before opening a tab")
		case <-poll.C:
		}
		err := b.connect(ctx, b.profile)
		if !errors.Is(err, os.ErrNotExist) && !errors.Is(err, errNotReady) {
			return err
		}
	}
}

func (b *browser) close() {
	b.quit()
	select {
	case <-b.done:
	case <-time.After(3 * time.Second):
		b.cmd.Process.Kill()
		<-b.done
	}
	if err := os.RemoveAll(b.profile); err != nil {
		warning.Printf("Cannot remove temporary browser profile %s: %v", b.profile, err)
	}
}

type pageState struct {
	Origin, SSID string
	Logout       bool
}

func (b *browser) wait(ctx context.Context, ready func(pageState) bool) (pageState, error) {
	poll := time.NewTicker(350 * time.Millisecond)
	defer poll.Stop()
	for {
		select {
		case <-ctx.Done():
			return pageState{}, ctx.Err()
		case <-b.done:
			return pageState{}, fmt.Errorf("browser closed")
		case <-poll.C:
			p, err := b.state(ctx)
			if errors.Is(err, errNavigation) {
				continue
			}
			if err != nil || ready(p) {
				return p, err
			}
		}
	}
}
