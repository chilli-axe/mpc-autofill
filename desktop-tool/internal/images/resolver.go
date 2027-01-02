package images

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"mpc-autofill/internal/order"
)

type Resolver struct {
	Directory    string
	DPI, Quality int
}

func (cdn Resolver) Resolve(ctx context.Context, card order.Image) (string, error) {
	path := card.ID
	if !filepath.IsAbs(path) {
		path = filepath.Join(cdn.Directory, path)
	}
	if card.Source != "Google Drive" && exists(path) {
		return path, nil
	}
	if card.Source == "Local File" {
		return "", fmt.Errorf("missing or empty local file %s", path)
	}
	if !driveID.MatchString(card.ID) {
		return "", fmt.Errorf("invalid CDN identifier %q", card.ID)
	}
	endpoint := driveCDN + "full/" + card.ID + ".jpg"
	metadata, err := cdn.metadata(ctx, card)
	if err != nil {
		return "", fmt.Errorf("%w\nDownload link - %s", err, endpoint)
	}
	dir := filepath.Join(cdn.Directory, "cards")
	name := strings.Map(func(r rune) rune {
		if r < 32 || strings.ContainsRune(`<>:"/\|?*`, r) {
			return -1
		}
		return r
	}, metadata.Name)
	stem := card.ID
	if name != "" && name != "." && name != ".." {
		if metadata.cached(filepath.Join(dir, name)) {
			return filepath.Join(dir, name), nil
		}
		ext := filepath.Ext(name)
		stem = strings.TrimSuffix(name, ext) + " (" + card.ID + ")"
		if metadata.cached(filepath.Join(dir, stem+ext)) {
			return filepath.Join(dir, stem+ext), nil
		}
	}
	if cdn.DPI > 0 {
		dir = filepath.Join(dir, fmt.Sprintf("%ddpi-q%d", cdn.DPI, cdn.Quality))
		endpoint += fmt.Sprintf("?dpi=%d&jpgQuality=%d", cdn.DPI, cdn.Quality)
	} else {
		dir = filepath.Join(dir, "original")
	}
	for _, ext := range []string{".jpg", ".png"} {
		if path := filepath.Join(dir, stem+ext); metadata.cached(path) {
			return path, nil
		}
	}
	path, err = downloadCDNImage(ctx, endpoint, dir, stem, metadata.SHA256Checksum)
	if err != nil {
		return "", fmt.Errorf("%w\nDownload link - %s", err, endpoint)
	}
	return path, nil
}

func exists(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.Mode().IsRegular() && info.Size() > 0
}
