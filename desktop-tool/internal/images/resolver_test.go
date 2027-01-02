package images

import (
	"context"
	"crypto/sha256"
	"fmt"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"mpc-autofill/internal/order"
)

const fixtureDir = "../../testdata/cards"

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
		if r.URL.RawQuery != "dpi=300&jpgQuality=95" {
			t.Fatal(r.URL)
		}
		return response(r, "truncated"), nil
	})
	cdn := Resolver{t.TempDir(), 800, 95}
	card := order.Image{ID: "abc", Name: "Sample.png", Source: "Google Drive"}
	for i := 0; i < 2; i++ {
		path, err := cdn.Resolve(context.Background(), card)
		if err != nil || filepath.Base(path) != "Sample (abc).jpg" {
			t.Fatalf("%s %v", path, err)
		}
		if _, err = os.Stat(path); err != nil {
			t.Fatal(err)
		}
	}
	cdn.DPI = 300
	if _, err := cdn.Resolve(context.Background(), card); err == nil {
		t.Fatal("accepted bad image")
	}
	if calls != 2 {
		t.Fatalf("expected 2 requests, got %d", calls)
	}
}

const simpleCubeID = "1JtXL6Ca9nQkvhwZZRR9ZuKA9_DzsFf1V"

func TestLiveCDN(t *testing.T) {
	if os.Getenv("MPC_TEST_CDN") != "1" {
		t.Skip("set MPC_TEST_CDN=1 to download the public Simple Cube fixture")
	}
	ctx := context.Background()
	cdn := Resolver{Directory: t.TempDir()}
	card := order.Image{ID: simpleCubeID}
	path, err := cdn.Resolve(ctx, card)
	if err != nil {
		t.Fatal(err)
	}
	const original = "f4231d8c277241b247ccb1056c476d55c21d85adf4a7d898d87d9bb69f785487"
	data, err := os.ReadFile(path)
	if err != nil || filepath.Base(path) != "Simple Cube ("+simpleCubeID+").png" || fmt.Sprintf("%x", sha256.Sum256(data)) != original {
		t.Fatalf("unexpected original %s: %v", path, err)
	}
	cdn.DPI, cdn.Quality = 300, 95
	path, err = cdn.Resolve(ctx, card)
	if err != nil {
		t.Fatal(err)
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	cfg, format, err := image.DecodeConfig(f)
	if err != nil || cfg.Height != 1110 || format != "jpeg" {
		t.Fatalf("expected 300 DPI JPEG, got %s height %d: %v", format, cfg.Height, err)
	}
}

func TestOriginalCache(t *testing.T) {
	data, err := os.ReadFile(filepath.Join(fixtureDir, "test_image.png"))
	if err != nil {
		t.Fatal(err)
	}
	original := string(data)
	cdn := Resolver{Directory: t.TempDir()}
	dir := filepath.Join(cdn.Directory, "cards")
	if err := os.MkdirAll(filepath.Join(dir, "original"), 0755); err != nil {
		t.Fatal(err)
	}
	card := order.Image{ID: "abc"}
	name := "Back (abc).png"
	legacy := filepath.Join(dir, name)
	path := filepath.Join(dir, "original", name)
	write := func(path, contents string) {
		t.Helper()
		if err := os.WriteFile(path, []byte(contents), 0600); err != nil {
			t.Fatal(err)
		}
	}
	old := http.DefaultTransport
	defer func() { http.DefaultTransport = old }()
	downloads := 0
	metadata := fmt.Sprintf(`{"name":"Back.png","sha256Checksum":"%x"}`, sha256.Sum256(data))
	body := original
	http.DefaultTransport = transport(func(r *http.Request) (*http.Response, error) {
		switch r.URL.String() {
		case driveCDN + "metadata/abc":
			return response(r, metadata), nil
		case driveCDN + "full/abc.jpg":
			downloads++
			return response(r, body), nil
		}
		return nil, fmt.Errorf("unexpected request %s", r.URL)
	})
	check := func(want string, count int) {
		t.Helper()
		got, err := cdn.Resolve(context.Background(), card)
		if err != nil || got != want || downloads != count {
			t.Fatalf("got %q, %d downloads, %v", got, downloads, err)
		}
	}
	write(legacy, original)
	check(legacy, 0)
	write(legacy, "processed")
	write(filepath.Join(dir, "Back.png"), "name collision")
	write(path, "stale original")
	check(path, 1)
	check(path, 1)
	write(path, "corrupt")
	body = "\xff\xd8\xffwrong image\xff\xd9"
	if _, err := cdn.Resolve(context.Background(), card); err == nil || !strings.Contains(err.Error(), "checksum mismatch") {
		t.Fatalf("accepted different bytes: %v", err)
	}
	if contents, err := os.ReadFile(path); err != nil || string(contents) != "corrupt" {
		t.Fatal("failed download replaced the cache entry")
	}
	metadata = `{"name":"Back.png"}`
	if _, err := cdn.Resolve(context.Background(), card); err == nil || downloads != 2 {
		t.Fatal("original requested without a checksum")
	}
	cdn.DPI, cdn.Quality = 800, 95
	check(filepath.Join(dir, "Back.png"), 2)
}

func TestLocalImageSources(t *testing.T) {
	cdn := Resolver{Directory: fixtureDir}
	for _, source := range []string{"Local File", ""} {
		path, err := cdn.Resolve(context.Background(), order.Image{ID: "Simple Lotus.png", Source: source})
		if err != nil || path != filepath.Join(cdn.Directory, "Simple Lotus.png") {
			t.Fatal(path, err)
		}
	}
	for _, card := range []order.Image{{ID: "absent", Source: "Local File"}, {ID: "../absent"}} {
		if _, err := cdn.Resolve(context.Background(), card); err == nil {
			t.Fatalf("accepted %v", card)
		}
	}
}

func TestMetadataUnavailable(t *testing.T) {
	old := http.DefaultTransport
	defer func() { http.DefaultTransport = old }()
	downloads := 0
	http.DefaultTransport = transport(func(r *http.Request) (*http.Response, error) {
		switch r.URL.String() {
		case driveCDN + "metadata/back":
			resp := response(r, "")
			resp.StatusCode, resp.Status = 429, "429 Too Many Requests"
			return resp, nil
		case driveCDN + "full/back.jpg?dpi=800&jpgQuality=95":
			downloads++
			return response(r, "\xff\xd8\xfftest\xff\xd9"), nil
		}
		return nil, fmt.Errorf("unexpected request %s", r.URL)
	})
	cdn := Resolver{Directory: t.TempDir()}
	card := order.Image{ID: "back", Source: "Google Drive"}
	if _, err := cdn.Resolve(context.Background(), card); err == nil || !strings.Contains(err.Error(), "429") || downloads != 0 {
		t.Fatalf("expected verification failure: %v", err)
	}
	cdn.DPI, cdn.Quality = 800, 95
	path, err := cdn.Resolve(context.Background(), card)
	if err != nil || filepath.Base(path) != "back.jpg" || downloads != 1 {
		t.Fatal(path, err, downloads)
	}
}
