package src

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"

	"github.com/go-rod/rod/lib/cdp"
)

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
	for _, browser := range []string{"brave", "edge"} {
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
		suffix := map[string]string{"chrome": `Google\Chrome\Application\chrome.exe`, "brave": `BraveSoftware\Brave-Browser\Application\brave.exe`, "edge": `Microsoft\Edge\Application\msedge.exe`}[name]
		for _, key := range []string{"ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"} {
			if dir := os.Getenv(key); dir != "" {
				paths = append(paths, filepath.Join(dir, suffix))
			}
		}
	case "darwin":
		app := map[string]string{"chrome": "Google Chrome", "brave": "Brave Browser", "edge": "Microsoft Edge"}[name]
		for _, dir := range []string{"/Applications", filepath.Join(os.Getenv("HOME"), "Applications")} {
			paths = append(paths, filepath.Join(dir, app+".app", "Contents", "MacOS", app))
		}
	default:
		paths = map[string][]string{"chrome": {"google-chrome", "google-chrome-stable", "chromium", "chromium-browser"}, "brave": {"brave-browser", "brave"}, "edge": {"microsoft-edge", "microsoft-edge-stable"}}[name]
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
	client  *cdp.Client
}

func launchBrowser(ctx context.Context, name, binary string) (*browser, error) {
	var err error
	if binary == "" {
		binary, err = browserPath(name)
		if err != nil {
			return nil, err
		}
	}
	dir, err := os.MkdirTemp("", "mpc-autofill-*")
	if err != nil {
		return nil, err
	}
	cmd := exec.Command(binary, "--user-data-dir="+dir, "--remote-debugging-port=0", "--no-first-run", "--no-default-browser-check", "about:blank")
	if err = cmd.Start(); err != nil {
		os.RemoveAll(dir)
		return nil, err
	}
	b := &browser{cmd: cmd, profile: dir, done: make(chan struct{})}
	go func() { cmd.Wait(); close(b.done) }()
	startup, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	if err = b.connect(startup); err != nil {
		b.close()
		return nil, fmt.Errorf("starting %s: %w", name, err)
	}
	return b, nil
}

func (b *browser) connect(ctx context.Context) error {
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
		data, err := os.ReadFile(filepath.Join(b.profile, "DevToolsActivePort"))
		if err != nil {
			continue
		}
		line, _, _ := strings.Cut(string(data), "\n")
		port, err := strconv.Atoi(strings.TrimSpace(line))
		if err != nil {
			continue
		}
		host := "127.0.0.1:" + strconv.Itoa(port)
		req, err := http.NewRequestWithContext(ctx, "GET", "http://"+host+"/json/list", nil)
		if err != nil {
			return err
		}
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			continue
		}
		var targets []struct{ ID, Type, URL string }
		err = json.NewDecoder(resp.Body).Decode(&targets)
		resp.Body.Close()
		if err != nil {
			return err
		}
		for _, target := range targets {
			if target.Type != "page" || target.URL != "about:blank" {
				continue
			}
			ws := new(cdp.WebSocket)
			if err = ws.Connect(ctx, "ws://"+host+"/devtools/page/"+target.ID, nil); err != nil {
				return err
			}
			b.client = cdp.New().Start(ws)
			go func() {
				for range b.client.Event() {
				}
			}()
			return nil
		}
	}
}

func (b *browser) close() {
	if b.client != nil {
		_ = b.call(context.Background(), "Browser.close", nil, nil)
	}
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

func (b *browser) call(ctx context.Context, method string, params map[string]any, out any) error {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	if params == nil {
		params = map[string]any{}
	}
	data, err := b.client.Call(ctx, "", method, params)
	if err != nil {
		return fmt.Errorf("%s: %w", method, err)
	}
	if out == nil {
		return nil
	}
	return json.Unmarshal(data, out)
}

func (b *browser) navigate(ctx context.Context, endpoint string) error {
	var response struct{ ErrorText string }
	if err := b.call(ctx, "Page.navigate", map[string]any{"url": endpoint}, &response); err != nil {
		return err
	}
	if response.ErrorText != "" {
		return errors.New(response.ErrorText)
	}
	return nil
}

type pageState struct {
	Origin, SSID string
	Logout       bool
}

func (b *browser) state(ctx context.Context) (pageState, error) {
	var result struct{ Result struct{ Value pageState } }
	expression := `({origin:location.origin,ssid:new URL(location.href).searchParams.get("ssid"),logout:Array.from(document.links).some(a=>a.href===location.origin+"/logout.aspx")})`
	err := b.call(ctx, "Runtime.evaluate", map[string]any{"expression": expression, "returnByValue": true}, &result)
	return result.Result.Value, err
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
			if errors.Is(err, cdp.ErrCtxDestroyed) || errors.Is(err, cdp.ErrCtxNotFound) {
				continue
			}
			if err != nil || ready(p) {
				return p, err
			}
		}
	}
}
