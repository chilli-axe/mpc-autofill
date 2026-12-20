package src

import (
	"context"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

type transport func(*http.Request) (*http.Response, error)

func (f transport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func response(r *http.Request, text string) *http.Response {
	return &http.Response{Request: r, StatusCode: 200, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(text))}
}

func TestCDNOnly(t *testing.T) {
	old := http.DefaultTransport
	defer func() { http.DefaultTransport = old }()
	calls := 0
	http.DefaultTransport = transport(func(r *http.Request) (*http.Response, error) {
		calls++
		if r.URL.Host != "cdn.mpcautofill.com" || r.URL.Path != "/images/google_drive/full/abc.jpg" {
			t.Fatalf("unexpected request %s", r.URL)
		}
		if calls == 1 {
			if r.URL.RawQuery != "dpi=800&jpgQuality=95" {
				t.Fatal(r.URL)
			}
			return response(r, "\xff\xd8\xfftest\xff\xd9"), nil
		}
		if r.URL.RawQuery != "" {
			t.Fatal(r.URL)
		}
		return response(r, "truncated"), nil
	})
	cdn := ImageCDN{t.TempDir(), 800, 95}
	card := CardImage{ID: "abc", Name: "Sample.png", Source: "Google Drive"}
	for i := 0; i < 2; i++ {
		path, err := cdn.resolve(context.Background(), card)
		if err != nil || filepath.Base(path) != "Sample (abc).jpg" {
			t.Fatalf("%s %v", path, err)
		}
		if _, err = os.Stat(path); err != nil {
			t.Fatal(err)
		}
	}
	cdn.DPI = 0
	if _, err := cdn.resolve(context.Background(), card); err == nil {
		t.Fatal("accepted bad image")
	}
	if calls != 2 {
		t.Fatalf("expected 2 requests, got %d", calls)
	}
}
