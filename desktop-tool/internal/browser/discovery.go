package browser

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
)

var Browsers = []string{"brave", "chrome", "edge", "firefox"}

func init() {
	if runtime.GOOS == "darwin" {
		Browsers = append(Browsers, "safari")
	}
}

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

func OpenSafari(endpoint string) error {
	return exec.Command("open", "-a", "Safari", endpoint).Run()
}

func OpenURL(endpoint string) error {
	command := "xdg-open"
	if runtime.GOOS == "darwin" {
		command = "open"
	}
	if runtime.GOOS == "windows" {
		return exec.Command("rundll32", "url.dll,FileProtocolHandler", endpoint).Run()
	}
	return exec.Command(command, endpoint).Run()
}
