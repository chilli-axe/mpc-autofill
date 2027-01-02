package printing

import (
	"context"
	"fmt"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"slices"
	"strings"
	"sync"
	"time"

	"golang.org/x/net/publicsuffix"
	"mpc-autofill/internal/browser"
	"mpc-autofill/internal/logging"
)

type sessionJar struct {
	*cookiejar.Jar
	mu      sync.Mutex
	changes []browser.CookieChange
}

func newJar() *sessionJar {
	jar, _ := cookiejar.New(&cookiejar.Options{PublicSuffixList: publicsuffix.List})
	return &sessionJar{Jar: jar}
}

func (j *sessionJar) Cookies(u *url.URL) []*http.Cookie {
	cookies := j.Jar.Cookies(u)
	names := make([]string, len(cookies))
	for i, c := range cookies {
		names[i] = c.Name
	}
	logging.Debug.Printf("Request cookies %s%s: %v", u.Host, u.Path, names)
	return cookies
}

func (j *sessionJar) SetCookies(u *url.URL, cookies []*http.Cookie) {
	j.mu.Lock()
	defer j.mu.Unlock()
	previous := j.Jar.Cookies(u)
	j.Jar.SetCookies(u, cookies)
	for _, cookie := range cookies {
		c := *cookie
		if c.MaxAge > 0 {
			c.Expires = time.Unix(time.Now().Unix()+int64(c.MaxAge), 0)
		}
		change := browser.CookieChange{Origin: *u, Cookie: c}
		logging.Debug.Printf("Set-Cookie %s%s: %s %s domain=%q path=%q", u.Host, u.Path, c.Name, change.Status(previous), c.Domain, c.Path)
		j.changes = append(j.changes, change)
	}
}

func (s *session) importCookies(ctx context.Context) error {
	cookies, err := s.browser.Cookies(ctx, s.site.BaseURL, requiredCookies)
	if err != nil {
		return err
	}
	jar := newJar()
	site, err := url.Parse(s.site.BaseURL)
	if err != nil {
		return err
	}
	host := site.Hostname()
	root := strings.TrimPrefix(host, "www.")
	for _, c := range cookies {
		if !slices.Contains(requiredCookies, c.Name) || c.Value == "" || c.Path != "/" {
			continue
		}
		if c.Domain != host && c.Domain != "."+host && c.Domain != "."+root {
			continue
		}
		cookie := &http.Cookie{Name: c.Name, Value: c.Value, Path: c.Path, Secure: c.Secure, HttpOnly: c.HTTPOnly}
		if strings.HasPrefix(c.Domain, ".") {
			cookie.Domain = c.Domain
		}
		if c.Expires > 0 {
			cookie.Expires = time.Unix(int64(c.Expires), 0)
		}
		logging.Debug.Printf("Browser cookie %s domain=%q path=%q secure=%t httpOnly=%t", c.Name, c.Domain, c.Path, c.Secure, c.HTTPOnly)
		jar.Jar.SetCookies(site, []*http.Cookie{cookie})
	}
	imported := jar.Jar.Cookies(site)
	for _, name := range requiredCookies {
		if !slices.ContainsFunc(imported, func(c *http.Cookie) bool { return c.Name == name }) {
			return fmt.Errorf("missing %s cookie for %s", name, host)
		}
	}
	s.client.Jar = jar
	return nil
}

func (s *session) syncBrowser(ctx context.Context) error {
	jar := s.client.Jar.(*sessionJar)
	jar.mu.Lock()
	defer jar.mu.Unlock()
	for _, change := range jar.changes {
		if err := s.browser.UpdateCookie(ctx, change); err != nil {
			return err
		}
	}
	jar.changes = nil
	return nil
}
