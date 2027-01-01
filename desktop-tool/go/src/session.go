package src

import (
	"fmt"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"slices"
	"strings"
	"sync"
	"time"

	"golang.org/x/net/publicsuffix"
)

var requiredCookies = []string{"__pcunck", "ASP.NET_SessionId"}

type cookieChange struct {
	origin url.URL
	cookie http.Cookie
}

type sessionJar struct {
	*cookiejar.Jar
	mu      sync.Mutex
	changes []cookieChange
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
	debug.Printf("Request cookies %s%s: %v", u.Host, u.Path, names)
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
		change := cookieChange{*u, c}
		debug.Printf("Set-Cookie %s%s: %s %s domain=%q path=%q", u.Host, u.Path, c.Name, change.status(previous), c.Domain, c.Path)
		j.changes = append(j.changes, change)
	}
}

type browserCookie struct {
	Name, Value, Domain, Path string
	Secure, HTTPOnly          bool
	Expires                   float64
}

func (change cookieChange) status(previous []*http.Cookie) string {
	if change.expired() {
		return "expired"
	}
	for _, old := range previous {
		if old.Name == change.cookie.Name {
			if old.Value == change.cookie.Value {
				return "unchanged"
			}
			return "changed"
		}
	}
	return "new"
}

func (change cookieChange) expired() bool {
	c := change.cookie
	return c.MaxAge < 0 || !c.Expires.IsZero() && c.Expires.Before(time.Now())
}

func (change cookieChange) sameSite() string {
	switch change.cookie.SameSite {
	case http.SameSiteStrictMode:
		return "Strict"
	case http.SameSiteLaxMode:
		return "Lax"
	case http.SameSiteNoneMode:
		return "None"
	}
	return ""
}

func (d *HTTPDriver) importCookies() error {
	cookies, err := d.browser.cookies(d.ctx, d.site.BaseURL)
	if err != nil {
		return err
	}
	jar := newJar()
	site, err := url.Parse(d.site.BaseURL)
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
		debug.Printf("Browser cookie %s domain=%q path=%q secure=%t httpOnly=%t", c.Name, c.Domain, c.Path, c.Secure, c.HTTPOnly)
		jar.Jar.SetCookies(site, []*http.Cookie{cookie})
	}
	imported := jar.Jar.Cookies(site)
	for _, name := range requiredCookies {
		if !slices.ContainsFunc(imported, func(c *http.Cookie) bool { return c.Name == name }) {
			return fmt.Errorf("missing %s cookie for %s", name, host)
		}
	}
	d.client.Jar = jar
	return nil
}

func (d *HTTPDriver) syncBrowser() error {
	jar := d.client.Jar.(*sessionJar)
	jar.mu.Lock()
	defer jar.mu.Unlock()
	for _, change := range jar.changes {
		if err := d.browser.updateCookie(d.ctx, change); err != nil {
			return err
		}
	}
	jar.changes = nil
	return nil
}

func (d *HTTPDriver) authenticate(method Method) error {
	if d.browser == nil {
		b, err := launchBrowser(d.ctx, d.BrowserName, d.Binary)
		if err != nil {
			return err
		}
		d.browser = b
	}
	d.browser.reviewing = false
	base := d.site.BaseURL
	signedIn := func(p pageState) bool { return p.Logout && p.Origin == base }
	state, err := d.browser.state(d.ctx)
	if err != nil {
		return err
	}
	if !signedIn(state) {
		Info.Printf("Sign in to %s in the browser window to continue.", d.site.Name)
		d.Progress.setState("Defining Order", "Awaiting user sign-in")
		if err = d.browser.navigate(d.ctx, base+"/login.aspx"); err != nil {
			return err
		}
		if _, err = d.browser.wait(d.ctx, signedIn); err != nil {
			return err
		}
	}
	if method != NewProject {
		Info.Println("Click 'Continue to edit' on your saved project to continue.")
		d.Progress.setState("Defining Order", "N/A")
		if err = d.browser.navigate(d.ctx, base+"/design/dn_temporary_designes.aspx"); err != nil {
			return err
		}
		state, err = d.browser.wait(d.ctx, func(p pageState) bool { return p.Origin == base && p.SSID != "" })
		if err != nil {
			return err
		}
		d.ssid = state.SSID
	}
	if err = d.importCookies(); err != nil {
		return err
	}
	return d.browser.navigate(d.ctx, "about:blank")
}
