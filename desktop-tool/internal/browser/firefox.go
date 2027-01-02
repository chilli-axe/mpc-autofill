package browser

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/gorilla/websocket"
)

type firefox struct {
	conn *websocket.Conn
	tab  string
	id   int
}

func (f *firefox) connect(ctx context.Context, profile string) error {
	data, err := os.ReadFile(filepath.Join(profile, "WebDriverBiDiServer.json"))
	if err != nil {
		return err
	}
	var server struct {
		Port int `json:"ws_port"`
	}
	if json.Unmarshal(data, &server) != nil || server.Port == 0 {
		return errNotReady
	}
	endpoint := fmt.Sprintf("ws://127.0.0.1:%d/session", server.Port)
	f.conn, _, err = websocket.DefaultDialer.DialContext(ctx, endpoint, nil)
	if err != nil {
		return err
	}
	if err = f.call(ctx, "session.new", map[string]any{"capabilities": map[string]any{}}, nil); err != nil {
		return err
	}
	var tree struct{ Contexts []struct{ Context string } }
	if err = f.call(ctx, "browsingContext.getTree", map[string]any{"maxDepth": 0}, &tree); err != nil {
		return err
	}
	if len(tree.Contexts) == 0 {
		return fmt.Errorf("Firefox opened without a tab")
	}
	f.tab = tree.Contexts[0].Context
	return nil
}

func (f *firefox) quit() {
	if f.conn != nil {
		_ = f.call(context.Background(), "browser.close", map[string]any{}, nil)
		f.conn.Close()
	}
}

// The session issues one command at a time and subscribes to no events.
func (f *firefox) call(ctx context.Context, method string, params map[string]any, out any) error {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	stop := context.AfterFunc(ctx, func() { f.conn.Close() })
	defer stop()
	f.id++
	if err := f.conn.WriteJSON(map[string]any{"id": f.id, "method": method, "params": params}); err != nil {
		return fmt.Errorf("%s: %w", method, err)
	}
	var reply struct {
		ID             int
		Error, Message string
		Result         json.RawMessage
	}
	if err := f.conn.ReadJSON(&reply); err != nil {
		return fmt.Errorf("%s: %w", method, err)
	}
	if reply.ID != f.id {
		return fmt.Errorf("%s: unexpected Firefox response ID %d", method, reply.ID)
	}
	if reply.Error != "" {
		if method == "script.evaluate" && reply.Error == "no such frame" {
			return ErrNavigation
		}
		return fmt.Errorf("%s: %s: %s", method, reply.Error, reply.Message)
	}
	if out == nil {
		return nil
	}
	return json.Unmarshal(reply.Result, out)
}

func (f *firefox) Navigate(ctx context.Context, endpoint string) error {
	return f.call(ctx, "browsingContext.navigate", map[string]any{"url": endpoint, "context": f.tab, "wait": "none"}, nil)
}

func (f *firefox) Evaluate(ctx context.Context, expression string, out any) error {
	var result struct {
		Type   string
		Result struct{ Value string }
	}
	err := f.call(ctx, "script.evaluate", map[string]any{
		"expression":   "JSON.stringify(" + expression + ")",
		"target":       map[string]string{"context": f.tab},
		"awaitPromise": false,
	}, &result)
	if err != nil {
		return err
	}
	if result.Type == "exception" {
		return fmt.Errorf("failed to read Firefox page state")
	}
	return json.Unmarshal([]byte(result.Result.Value), out)
}

func (f *firefox) Cookies(ctx context.Context, _ string, names []string) ([]Cookie, error) {
	var cookies []Cookie
	for _, name := range names {
		matches, err := f.cookiesByName(ctx, name)
		if err != nil {
			return nil, err
		}
		cookies = append(cookies, matches...)
	}
	return cookies, nil
}

func (f *firefox) cookiesByName(ctx context.Context, name string) ([]Cookie, error) {
	var response struct {
		Cookies []struct {
			Name, Domain, Path string
			Secure, HTTPOnly   bool
			Expiry             float64
			Value              struct{ Type, Value string }
		}
	}
	if err := f.call(ctx, "storage.getCookies", map[string]any{"filter": map[string]string{"name": name}}, &response); err != nil {
		return nil, err
	}
	cookies := make([]Cookie, 0, len(response.Cookies))
	for _, c := range response.Cookies {
		value := c.Value.Value
		if c.Value.Type == "base64" {
			decoded, err := base64.StdEncoding.DecodeString(value)
			if err != nil {
				return nil, err
			}
			value = string(decoded)
		}
		cookies = append(cookies, Cookie{Name: c.Name, Domain: c.Domain, Path: c.Path, Value: value, Secure: c.Secure, HTTPOnly: c.HTTPOnly, Expires: c.Expiry})
	}
	return cookies, nil
}

func (change CookieChange) firefoxFilter() map[string]any {
	c := change.Cookie
	domain := change.Origin.Hostname()
	if c.Domain != "" {
		domain = "." + strings.TrimPrefix(c.Domain, ".")
	}
	path := c.Path
	if !strings.HasPrefix(path, "/") {
		path = "/"
		if i := strings.LastIndexByte(change.Origin.Path, '/'); i > 0 {
			path = change.Origin.Path[:i]
		}
	}
	return map[string]any{"name": c.Name, "domain": domain, "path": path}
}

func (f *firefox) UpdateCookie(ctx context.Context, change CookieChange) error {
	params := change.firefoxFilter()
	if change.Expired() {
		return f.call(ctx, "storage.deleteCookies", map[string]any{"filter": params}, nil)
	}
	c := change.Cookie
	params["value"] = map[string]string{"type": "string", "value": c.Value}
	params["secure"] = c.Secure
	params["httpOnly"] = c.HttpOnly
	if !c.Expires.IsZero() {
		params["expiry"] = c.Expires.Unix()
	}
	if policy := change.sameSite(); policy != "" {
		params["sameSite"] = strings.ToLower(policy)
	}
	return f.call(ctx, "storage.setCookie", map[string]any{"cookie": params}, nil)
}
