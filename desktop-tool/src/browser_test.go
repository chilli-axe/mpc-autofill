package src

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"testing"
	"time"
)

func TestMain(m *testing.M) {
	if RunBrowserHost() {
		return
	}
	os.Exit(m.Run())
}

func TestBrowserSession(t *testing.T) {
	name := os.Getenv("MPC_TEST_BROWSER")
	if name == "" {
		t.Skip("set MPC_TEST_BROWSER to run against a local browser")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()
	review := make(chan string, 1)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/login.aspx":
			w.Header().Add("Set-Cookie", "ASP.NET_SessionId=initial; HttpOnly; Path=/")
			w.Header().Add("Set-Cookie", "__pcunck=initial; Path=/")
			fmt.Fprint(w, `<a href="/logout.aspx">Log out</a>`)
		case "/design/dn_temporary_designes.aspx":
			http.Redirect(w, r, "/edit?ssid=saved", http.StatusFound)
		case "/update":
			for _, name := range []string{"__pcunck", "ASP.NET_SessionId"} {
				if c, err := r.Cookie(name); err != nil || c.Value != "initial" {
					t.Errorf("missing %s cookie", name)
				}
			}
			w.Header().Add("Set-Cookie", "ASP.NET_SessionId=updated; Path=/; HttpOnly; SameSite=Lax; Max-Age=120")
			w.Header().Add("Set-Cookie", "__pcunck=; Max-Age=0; Path=/")
		case "/review":
			review <- r.Header.Get("Cookie")
		}
	}))
	defer server.Close()
	d := NewDriver(ctx, TargetSite{Name: "Local test", BaseURL: server.URL})
	d.BrowserName = name

	defer func() {
		if b := d.browser; b != nil {
			select {
			case <-b.done:
			default:
				b.quit()
			}
		}
	}()
	if err := d.authenticate(ContinueProject); err != nil {
		t.Fatal(err)
	}
	b := d.browser
	if d.ssid != "saved" {
		t.Fatal(d.ssid)
	}
	req, err := http.NewRequestWithContext(ctx, "GET", server.URL+"/update", nil)
	if err != nil {
		t.Fatal(err)
	}
	resp, err := d.client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if err = d.review(server.URL+"/review", true); err != nil {
		t.Fatal(err)
	}
	d.Close()
	select {
	case got := <-review:
		if got != "ASP.NET_SessionId=updated" {
			t.Fatalf("review cookies: %q", got)
		}
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	if _, err = b.state(ctx); err != nil {
		t.Fatalf("review closed with the CLI: %v", err)
	}
	b.quit()
	select {
	case <-b.done:
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	if _, err = os.Stat(b.profile); !os.IsNotExist(err) {
		t.Fatalf("temporary profile remains after browser exit: %v", err)
	}
}

func TestFirefoxCookieScope(t *testing.T) {
	change := cookieChange{origin: url.URL{Host: "www.makeplayingcards.com", Path: "/design/save.aspx"}, cookie: http.Cookie{Name: "ASP.NET_SessionId"}}
	filter := change.firefoxFilter()
	if filter["domain"] != "www.makeplayingcards.com" || filter["path"] != "/design" {
		t.Fatal(filter)
	}
	change.cookie.Domain = "makeplayingcards.com"
	change.cookie.Path = "/"
	filter = change.firefoxFilter()
	if filter["domain"] != ".makeplayingcards.com" || filter["path"] != "/" {
		t.Fatal(filter)
	}
}
