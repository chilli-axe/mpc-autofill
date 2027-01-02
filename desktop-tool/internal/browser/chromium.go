package browser

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/go-rod/rod/lib/cdp"
)

type Chromium struct{ Client *cdp.Client }

func (b *Chromium) connect(ctx context.Context, profile string) error {
	data, err := os.ReadFile(filepath.Join(profile, "DevToolsActivePort"))
	if err != nil {
		return err
	}
	line, _, _ := strings.Cut(string(data), "\n")
	port, err := strconv.Atoi(strings.TrimSpace(line))
	if err != nil {
		return errNotReady
	}
	host := "127.0.0.1:" + strconv.Itoa(port)
	req, err := http.NewRequestWithContext(ctx, "GET", "http://"+host+"/json/list", nil)
	if err != nil {
		return err
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return errNotReady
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
		b.Client = cdp.New().Start(ws)
		go func() {
			for range b.Client.Event() {
			}
		}()
		return nil
	}
	return errNotReady
}

func (b *Chromium) quit() {
	if b.Client != nil {
		_ = b.call(context.Background(), "Browser.close", nil, nil)
	}
}

func (b *Chromium) call(ctx context.Context, method string, params map[string]any, out any) error {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	if params == nil {
		params = map[string]any{}
	}
	data, err := b.Client.Call(ctx, "", method, params)
	if err != nil {
		return fmt.Errorf("%s: %w", method, err)
	}
	if out == nil {
		return nil
	}
	return json.Unmarshal(data, out)
}

func (b *Chromium) Navigate(ctx context.Context, endpoint string) error {
	var response struct{ ErrorText string }
	if err := b.call(ctx, "Page.navigate", map[string]any{"url": endpoint}, &response); err != nil {
		return err
	}
	if response.ErrorText != "" {
		return errors.New(response.ErrorText)
	}
	return nil
}

func (b *Chromium) Evaluate(ctx context.Context, expression string, out any) error {
	var result struct {
		Result struct{ Value json.RawMessage }
	}
	err := b.call(ctx, "Runtime.evaluate", map[string]any{"expression": expression, "returnByValue": true}, &result)
	if errors.Is(err, cdp.ErrCtxDestroyed) || errors.Is(err, cdp.ErrCtxNotFound) {
		return ErrNavigation
	}
	if err != nil {
		return err
	}
	return json.Unmarshal(result.Result.Value, out)
}

func (b *Chromium) Cookies(ctx context.Context, site string, _ []string) ([]Cookie, error) {
	var response struct{ Cookies []Cookie }
	err := b.call(ctx, "Network.getCookies", map[string]any{"urls": []string{site}}, &response)
	return response.Cookies, err
}

func (b *Chromium) UpdateCookie(ctx context.Context, change CookieChange) error {
	c := change.Cookie
	params := map[string]any{"name": c.Name, "url": change.Origin.String()}
	if c.Domain != "" {
		params["domain"] = c.Domain
	}
	if c.Path != "" {
		params["path"] = c.Path
	}
	if change.Expired() {
		return b.call(ctx, "Network.deleteCookies", params, nil)
	}
	params["value"] = c.Value
	params["secure"] = c.Secure
	params["httpOnly"] = c.HttpOnly
	if !c.Expires.IsZero() {
		params["expires"] = c.Expires.Unix()
	}
	if policy := change.sameSite(); policy != "" {
		params["sameSite"] = policy
	}
	var result struct{ Success bool }
	if err := b.call(ctx, "Network.setCookie", params, &result); err != nil {
		return err
	}
	if !result.Success {
		return fmt.Errorf("browser refused session update")
	}
	return nil
}
