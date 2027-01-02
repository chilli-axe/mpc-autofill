package browser

import (
	"net/http"
	"net/url"
	"strings"
	"time"
)

type CookieChange struct {
	Origin url.URL
	Cookie http.Cookie
}

type Cookie struct {
	Name, Value, Domain, Path string
	Secure, HTTPOnly          bool
	Expires                   float64
}

func (change CookieChange) Status(previous []*http.Cookie) string {
	if change.Expired() {
		return "expired"
	}
	for _, old := range previous {
		if old.Name == change.Cookie.Name {
			if old.Value == change.Cookie.Value {
				return "unchanged"
			}
			return "changed"
		}
	}
	return "new"
}

func (change CookieChange) Expired() bool {
	c := change.Cookie
	return c.MaxAge < 0 || !c.Expires.IsZero() && c.Expires.Before(time.Now())
}

func (change CookieChange) sameSite() string {
	switch change.Cookie.SameSite {
	case http.SameSiteStrictMode:
		return "Strict"
	case http.SameSiteLaxMode:
		return "Lax"
	case http.SameSiteNoneMode:
		return "None"
	}
	return ""
}

func (change CookieChange) path() string {
	if strings.HasPrefix(change.Cookie.Path, "/") {
		return change.Cookie.Path
	}
	if i := strings.LastIndexByte(change.Origin.Path, '/'); i > 0 {
		return change.Origin.Path[:i]
	}
	return "/"
}

// WebDriver writes cookies to the active page, even for responses from upload servers.
func (change CookieChange) appliesTo(host string) bool {
	source := change.Origin.Hostname()
	domain := strings.TrimPrefix(strings.ToLower(change.Cookie.Domain), ".")
	if domain == "" || domain == host {
		return source == host
	}
	root := strings.TrimPrefix(host, "www.")
	return domain == root && (source == root || strings.HasSuffix(source, "."+root))
}
