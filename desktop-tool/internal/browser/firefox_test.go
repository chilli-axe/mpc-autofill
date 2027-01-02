package browser

import (
	"net/http"
	"net/url"
	"testing"
)

func TestFirefoxCookieScope(t *testing.T) {
	change := CookieChange{Origin: url.URL{Host: "www.makeplayingcards.com", Path: "/design/save.aspx"}, Cookie: http.Cookie{Name: "ASP.NET_SessionId"}}
	filter := change.firefoxFilter()
	if filter["domain"] != "www.makeplayingcards.com" || filter["path"] != "/design" {
		t.Fatal(filter)
	}
	change.Cookie.Domain = "makeplayingcards.com"
	change.Cookie.Path = "/"
	filter = change.firefoxFilter()
	if filter["domain"] != ".makeplayingcards.com" || filter["path"] != "/" {
		t.Fatal(filter)
	}
}
