package browser

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"syscall"
	"time"
)

const safariSetup = "run 'safaridriver --enable' once in Terminal, quit Safari with Command-Q and try again"

var safariClient = &http.Client{
	Timeout:       30 * time.Second,
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

type Safari struct {
	site     url.URL
	endpoint string
	id       string
}

// Safari manages its own isolated profile. Keep the driver alive after the
// CLI exits only while the user still has a review window under automation.
func hostSafari(output *json.Encoder) error {
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		return err
	}
	port := listener.Addr().(*net.TCPAddr).Port
	listener.Close()
	cmd := exec.Command("/usr/bin/safaridriver", "--port", fmt.Sprint(port))
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("starting safaridriver: %w", err)
	}
	endpoint := fmt.Sprintf("http://127.0.0.1:%d/session", port)
	if err := output.Encode(browserStartup{SafariEndpoint: endpoint}); err != nil {
		cmd.Process.Kill()
	}
	go func() {
		defer cmd.Process.Kill()
		id, err := io.ReadAll(os.Stdin)
		if err == nil && len(id) > 0 {
			s := Safari{endpoint: endpoint, id: string(id)}
			s.waitForReview()
		}
	}()
	cmd.Wait()
	return nil
}

func (s *Safari) waitForReview() {
	for {
		var windows []string
		if err := s.call(context.Background(), "GET", "/window/handles", nil, &windows); err != nil || len(windows) == 0 {
			return
		}
		time.Sleep(time.Second)
	}
}

func (s *Safari) connect(ctx context.Context, _ string) error {
	var session struct{ SessionID string }
	capabilities := map[string]any{"alwaysMatch": map[string]string{"browserName": "Safari"}}
	err := s.call(ctx, "POST", "", map[string]any{"capabilities": capabilities}, &session)
	if errors.Is(err, syscall.ECONNREFUSED) {
		return errNotReady
	}
	if ctx.Err() != nil {
		return ctx.Err()
	}
	if err != nil || session.SessionID == "" {
		return errors.New(safariSetup)
	}
	s.id = session.SessionID
	return nil
}

func (s *Safari) quit() {
	if s.id != "" {
		_ = s.call(context.Background(), "DELETE", "", nil, nil)
	}
}

func (s *Safari) call(ctx context.Context, method, path string, body, out any) error {
	var buf bytes.Buffer
	if body != nil {
		if err := json.NewEncoder(&buf).Encode(body); err != nil {
			return err
		}
	}
	endpoint := s.endpoint
	if s.id != "" {
		endpoint += "/" + url.PathEscape(s.id)
	}
	req, err := http.NewRequestWithContext(ctx, method, endpoint+path, &buf)
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := safariClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	var reply struct{ Value json.RawMessage }
	if err := json.NewDecoder(resp.Body).Decode(&reply); err != nil {
		return err
	}
	if resp.StatusCode != http.StatusOK {
		var failure struct{ Error string }
		json.Unmarshal(reply.Value, &failure)
		if path == "/execute/sync" && failure.Error == "no such window" {
			return ErrNavigation
		}
		return fmt.Errorf("safaridriver: %s (%s)", failure.Error, resp.Status)
	}
	if out == nil {
		return nil
	}
	return json.Unmarshal(reply.Value, out)
}

func (s *Safari) Navigate(ctx context.Context, endpoint string) error {
	return s.call(ctx, "POST", "/url", map[string]string{"url": endpoint}, nil)
}

func (s *Safari) Evaluate(ctx context.Context, expression string, out any) error {
	return s.Execute(ctx, "return "+expression, []any{}, out)
}

func (s *Safari) Execute(ctx context.Context, script string, args []any, out any) error {
	return s.call(ctx, "POST", "/execute/sync", map[string]any{"script": script, "args": args}, out)
}

func (s *Safari) Cookies(ctx context.Context, origin string, _ []string) ([]Cookie, error) {
	var data []struct {
		Cookie
		Expiry float64
	}
	if err := s.call(ctx, "GET", "/cookie", nil, &data); err != nil {
		return nil, err
	}
	site, err := url.Parse(origin)
	if err != nil {
		return nil, err
	}
	s.site = *site
	cookies := make([]Cookie, len(data))
	for i, c := range data {
		cookies[i] = c.Cookie
		cookies[i].Expires = c.Expiry
	}
	return cookies, nil
}

func (s *Safari) UpdateCookie(ctx context.Context, change CookieChange) error {
	if !change.appliesTo(s.site.Hostname()) {
		return nil
	}
	var origin string
	if err := s.Evaluate(ctx, "location.origin", &origin); err != nil {
		return err
	}
	if origin != s.site.String() {
		return errors.New("Safari left the printing site before review")
	}
	c := change.Cookie
	if change.Expired() {
		return s.call(ctx, "DELETE", "/cookie/"+url.PathEscape(c.Name), nil, nil)
	}
	cookie := map[string]any{
		"name": c.Name, "value": c.Value, "path": change.path(),
		"secure": c.Secure, "httpOnly": c.HttpOnly,
	}
	if c.Domain != "" {
		cookie["domain"] = c.Domain
	}
	if !c.Expires.IsZero() {
		cookie["expiry"] = c.Expires.Unix()
	}
	if policy := change.sameSite(); policy != "" {
		cookie["sameSite"] = policy
	}
	return s.call(ctx, "POST", "/cookie", map[string]any{"cookie": cookie}, nil)
}
