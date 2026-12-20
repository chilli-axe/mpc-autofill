package src

import (
	"fmt"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"strings"
	"sync"
	"time"

	"golang.org/x/net/publicsuffix"
)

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

func (j *sessionJar) SetCookies(u *url.URL, cookies []*http.Cookie) {
	j.mu.Lock()
	defer j.mu.Unlock()
	j.Jar.SetCookies(u, cookies)
	for _, cookie := range cookies {
		j.changes = append(j.changes, cookieChange{*u, *cookie})
	}
}

type browserCookie struct {
	Name, Value, Domain, Path string
	Secure, HTTPOnly          bool
	Expires                   float64
}

func (d *HTTPDriver) importCookies() error {
	var response struct{ Cookies []browserCookie }
	if err := d.browser.call(d.ctx, "Network.getAllCookies", nil, &response); err != nil {
		return err
	}
	jar := newJar()
	root := strings.TrimPrefix(d.site.BaseURL, "https://www.")
	for _, c := range response.Cookies {
		host := strings.TrimPrefix(c.Domain, ".")
		if host != root && !strings.HasSuffix(host, "."+root) {
			continue
		}
		cookie := &http.Cookie{Name: c.Name, Value: c.Value, Path: c.Path, Secure: c.Secure, HttpOnly: c.HTTPOnly}
		if strings.HasPrefix(c.Domain, ".") {
			cookie.Domain = c.Domain
		}
		if c.Expires > 0 {
			cookie.Expires = time.Unix(int64(c.Expires), 0)
		}
		jar.Jar.SetCookies(&url.URL{Scheme: "https", Host: host, Path: c.Path}, []*http.Cookie{cookie})
	}
	d.client.Jar = jar
	return nil
}

func (d *HTTPDriver) syncBrowser() error {
	jar := d.client.Jar.(*sessionJar)
	jar.mu.Lock()
	defer jar.mu.Unlock()
	for _, change := range jar.changes {
		c := change.cookie
		params := map[string]any{"name": c.Name, "url": change.origin.String()}
		if c.Domain != "" {
			params["domain"] = c.Domain
		}
		if c.Path != "" {
			params["path"] = c.Path
		}
		if c.MaxAge < 0 || c.MaxAge == 0 && !c.Expires.IsZero() && c.Expires.Before(time.Now()) {
			if err := d.browser.call(d.ctx, "Network.deleteCookies", params, nil); err != nil {
				return err
			}
			continue
		}
		params["value"] = c.Value
		params["secure"] = c.Secure
		params["httpOnly"] = c.HttpOnly
		if c.MaxAge > 0 {
			params["expires"] = time.Now().Unix() + int64(c.MaxAge)
		} else if !c.Expires.IsZero() {
			params["expires"] = c.Expires.Unix()
		}
		if policy := map[http.SameSite]string{http.SameSiteStrictMode: "Strict", http.SameSiteLaxMode: "Lax", http.SameSiteNoneMode: "None"}[c.SameSite]; policy != "" {
			params["sameSite"] = policy
		}
		var result struct{ Success bool }
		if err := d.browser.call(d.ctx, "Network.setCookie", params, &result); err != nil {
			return err
		}
		if !result.Success {
			return fmt.Errorf("browser refused session update")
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
	base := d.site.BaseURL
	signedIn := func(p pageState) bool { return p.Logout && p.Origin == base }
	state, err := d.browser.state(d.ctx)
	if err != nil {
		return err
	}
	if !signedIn(state) {
		fmt.Printf("Sign in to %s in the browser to continue.\n", d.site.Name)
		if err = d.browser.navigate(d.ctx, base+"/login.aspx"); err != nil {
			return err
		}
		if _, err = d.browser.wait(d.ctx, signedIn); err != nil {
			return err
		}
	}
	if method != NewProject {
		fmt.Println("Click 'Continue to edit' on the saved project.")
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
