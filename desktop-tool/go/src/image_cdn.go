package src

import (
	"bytes"
	"context"
	"crypto/sha1"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

type ImageCDN struct {
	Directory    string
	DPI, Quality int
}

type downloadedImage struct {
	Name      string
	Path, PID string
	Slots     []int
	Err       error
}

func (cdn ImageCDN) resolve(ctx context.Context, card CardImage) (string, error) {
	path := card.ID
	if !filepath.IsAbs(path) {
		path = filepath.Join(cdn.Directory, path)
	}
	if exists(path) {
		return path, nil
	}
	if card.Source == "Local File" {
		return "", fmt.Errorf("missing or empty local file %s", path)
	}
	if strings.ContainsAny(card.ID, "/\\:") || card.ID == "." || card.ID == ".." {
		return "", fmt.Errorf("invalid CDN identifier %q", card.ID)
	}
	dir := filepath.Join(cdn.Directory, "cards")
	name := strings.Map(func(r rune) rune {
		if r < 32 || strings.ContainsRune(`<>:"/\|?*`, r) {
			return -1
		}
		return r
	}, card.Name)
	stem := card.ID
	if name != "" && name != "." && name != ".." {
		if exists(filepath.Join(dir, name)) {
			return filepath.Join(dir, name), nil
		}
		ext := filepath.Ext(name)
		stem = strings.TrimSuffix(name, ext) + " (" + card.ID + ")"
		if exists(filepath.Join(dir, stem+ext)) {
			return filepath.Join(dir, stem+ext), nil
		}
	}
	endpoint := "https://cdn.mpcautofill.com/images/google_drive/full/" + url.PathEscape(card.ID) + ".jpg"
	if cdn.DPI > 0 {
		dir = filepath.Join(dir, fmt.Sprintf("%ddpi-q%d", cdn.DPI, cdn.Quality))
		endpoint += fmt.Sprintf("?dpi=%d&jpgQuality=%d", cdn.DPI, cdn.Quality)
	} else {
		dir = filepath.Join(dir, "original")
	}
	for _, ext := range []string{".jpg", ".png"} {
		if path := filepath.Join(dir, stem+ext); exists(path) {
			return path, nil
		}
	}
	path, err := downloadCDNImage(ctx, endpoint, dir, stem)
	if err != nil {
		return "", fmt.Errorf("%w\nDownload link - %s", err, endpoint)
	}
	return path, nil
}

func downloadCDNImage(ctx context.Context, endpoint, dir, stem string) (string, error) {
	req, err := http.NewRequestWithContext(ctx, "GET", endpoint, nil)
	if err != nil {
		return "", err
	}
	resp, err := (&http.Client{Timeout: 35 * time.Second}).Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return "", fmt.Errorf("CDN returned %s", resp.Status)
	}
	data, err := io.ReadAll(resp.Body)
	if err != nil {
		return "", err
	}
	var ext string
	switch {
	case bytes.HasPrefix(data, []byte("\xff\xd8\xff")) && bytes.HasSuffix(data, []byte("\xff\xd9")):
		ext = ".jpg"
	case bytes.HasPrefix(data, []byte("\x89PNG\r\n\x1a\n")) && bytes.HasSuffix(data, []byte("IEND\xaeB\x60\x82")):
		ext = ".png"
	default:
		return "", fmt.Errorf("CDN returned an incomplete or invalid image")
	}
	if err = os.MkdirAll(dir, 0755); err != nil {
		return "", err
	}
	file, err := os.CreateTemp(dir, ".download-*")
	if err != nil {
		return "", err
	}
	defer os.Remove(file.Name())
	_, err = file.Write(data)
	closeErr := file.Close()
	if err != nil {
		return "", err
	}
	if closeErr != nil {
		return "", closeErr
	}
	path := filepath.Join(dir, stem+ext)
	return path, os.Rename(file.Name(), path)
}

func exists(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.Mode().IsRegular() && info.Size() > 0
}

func imagePID(path string) (string, error) {
	file, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer file.Close()
	var header [8]byte
	if _, err = io.ReadFull(file, header[:]); err != nil {
		return "", err
	}
	if !bytes.HasPrefix(header[:], []byte("\xff\xd8\xff")) && string(header[:]) != "\x89PNG\r\n\x1a\n" {
		return "", fmt.Errorf("%s is not a PNG or JPEG", path)
	}
	hash := sha1.New()
	hash.Write(header[:])
	if _, err = io.Copy(hash, file); err != nil {
		return "", err
	}
	return fmt.Sprintf("%X", hash.Sum(nil)), nil
}

func (cdn ImageCDN) downloadImages(ctx context.Context, cards []CardImage) <-chan downloadedImage {
	slots := map[string][]int{}
	jobs := make(chan CardImage, len(cards))
	for i, card := range cards {
		if card.ID == "" {
			continue
		}
		if slots[card.ID] == nil {
			jobs <- card
		}
		slots[card.ID] = append(slots[card.ID], i)
	}
	close(jobs)
	results := make(chan downloadedImage, len(slots))
	workers := min(threads, len(slots))
	var done sync.WaitGroup
	done.Add(workers)
	for i := 0; i < workers; i++ {
		go func() {
			defer done.Done()
			for card := range jobs {
				if ctx.Err() != nil {
					return
				}
				image := downloadedImage{Name: card.Name, Slots: slots[card.ID]}
				if image.Name == "" {
					image.Name = filepath.Base(card.ID)
				}
				image.Path, image.Err = cdn.resolve(ctx, card)
				if image.Err == nil {
					image.PID, image.Err = imagePID(image.Path)
				}
				if image.Err != nil {
					image.Err = fmt.Errorf("Failed to download '%s' - allocated to slot/s %v.\n%w", image.Name, image.Slots, image.Err)
				}
				results <- image
			}
		}()
	}
	go func() {
		done.Wait()
		close(results)
	}()
	return results
}
