package browser

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"
)

func TestSafariCookies(t *testing.T) {
	const site = "https://www.makeplayingcards.com"
	expiry := time.Now().Add(time.Hour).Unix()
	var writes []string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Method + " " + r.URL.Path {
		case "GET /session/test/cookie":
			fmt.Fprintf(w, `{"value":[{"name":"session","value":"old","httpOnly":true,"expiry":%d}]}`, expiry)
		case "POST /session/test/execute/sync":
			fmt.Fprintf(w, `{"value":%q}`, site)
		case "POST /session/test/cookie":
			var body struct{ Cookie map[string]any }
			if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
				t.Error(err)
			}
			c := body.Cookie
			if c["value"] != "new" || c["httpOnly"] != true || c["path"] != "/design" || c["expiry"] != float64(expiry) {
				t.Error(c)
			}
			writes = append(writes, "set")
			fmt.Fprint(w, `{"value":null}`)
		case "DELETE /session/test/cookie/session":
			writes = append(writes, "delete")
			fmt.Fprint(w, `{"value":null}`)
		default:
			t.Errorf("unexpected %s %s", r.Method, r.URL.Path)
		}
	}))
	defer func() {
		server.Close()
		if strings.Join(writes, ",") != "set,delete" {
			t.Error(writes)
		}
	}()
	s := Safari{endpoint: server.URL + "/session", id: "test"}
	cookies, err := s.Cookies(t.Context(), site, []string{"session"})
	if err != nil || len(cookies) != 1 || !cookies[0].HTTPOnly || cookies[0].Expires != float64(expiry) {
		t.Fatal(cookies, err)
	}
	change := CookieChange{
		Origin: url.URL{Host: "www.makeplayingcards.com", Path: "/design/save.aspx"},
		Cookie: http.Cookie{Name: "session", Value: "new", HttpOnly: true, Expires: time.Unix(expiry, 0)},
	}
	for _, host := range []string{"www.makeplayingcards.com", "cd2.makeplayingcards.com"} {
		change.Origin.Host = host
		for _, age := range []int{0, -1} {
			change.Cookie.MaxAge = age
			if err := s.UpdateCookie(t.Context(), change); err != nil {
				t.Fatal(err)
			}
		}
	}
}

func TestSafariScriptErrors(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNotFound)
		fmt.Fprint(w, `{"value":{"error":"no such window","message":"script arguments: secret"}}`)
	}))
	defer server.Close()
	s := Safari{endpoint: server.URL, id: "test"}
	err := s.Execute(t.Context(), "return arguments[0]", []any{"secret"}, nil)
	if !errors.Is(err, ErrNavigation) || strings.Contains(err.Error(), "secret") {
		t.Fatal(err)
	}
}
