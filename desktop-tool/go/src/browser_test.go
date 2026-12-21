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
			w.Header().Add("Set-Cookie", "account=initial; HttpOnly; Path=/")
			w.Header().Add("Set-Cookie", "old=expired; Path=/")
			fmt.Fprint(w, `<a href="/logout.aspx">Log out</a>`)
		case "/design/dn_temporary_designes.aspx":
			http.Redirect(w, r, "/edit?ssid=saved", http.StatusFound)
		case "/update":
			if c, err := r.Cookie("account"); err != nil || c.Value != "initial" {
				t.Error("missing login cookie")
			}
			w.Header().Add("Set-Cookie", "account=updated; Path=/; HttpOnly; SameSite=Lax; Max-Age=120")
			w.Header().Add("Set-Cookie", "old=; Max-Age=0; Path=/")
		case "/review":
			review <- r.Header.Get("Cookie")
		}
	}))
	defer server.Close()
	d := NewDriver(ctx, TargetSite{Name: "Local test", BaseURL: server.URL})
	d.BrowserName = name
	defer d.Close()
	if err := d.authenticate(ContinueProject); err != nil {
		t.Fatal(err)
	}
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
	if err = d.syncBrowser(); err != nil {
		t.Fatal(err)
	}
	if err = d.browser.navigate(ctx, server.URL+"/review"); err != nil {
		t.Fatal(err)
	}
	select {
	case got := <-review:
		if got != "account=updated" {
			t.Fatalf("review cookies: %q", got)
		}
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
}

func TestFirefoxCookieScope(t *testing.T) {
	change := cookieChange{origin: url.URL{Host: "www.makeplayingcards.com", Path: "/design/save.aspx"}, cookie: http.Cookie{Name: "account"}}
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
