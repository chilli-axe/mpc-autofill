package browser

import (
	"net/http"
	"net/url"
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
