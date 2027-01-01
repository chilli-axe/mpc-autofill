package src

import (
	"bytes"
	"context"
	"crypto/sha1"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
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

const driveCDN = "https://cdn.mpcautofill.com/images/google_drive/"

var driveID = regexp.MustCompile(`^[a-zA-Z0-9_-]+$`)

type imageMetadata struct {
	Name           string
	SHA256Checksum string
}

func (cdn ImageCDN) metadata(ctx context.Context, card CardImage) (imageMetadata, error) {
	if cdn.DPI > 0 && card.Name != "" {
		return imageMetadata{Name: card.Name}, nil
	}
	var metadata imageMetadata
	data, err := fetchCDN(ctx, driveCDN+"metadata/"+card.ID)
	if err == nil {
		err = json.Unmarshal(data, &metadata)
	}
	if card.Name != "" {
		metadata.Name = card.Name
	}
	if cdn.DPI > 0 {
		// A filename is optional for transformed images.
		return imageMetadata{Name: metadata.Name}, nil
	}
	if err != nil {
		return metadata, fmt.Errorf("cannot verify original: %w", err)
	}
	if digest, err := hex.DecodeString(metadata.SHA256Checksum); err != nil || len(digest) != sha256.Size {
		return metadata, fmt.Errorf("missing or invalid original checksum")
	}
	return metadata, nil
}

func (m imageMetadata) cached(path string) bool {
	if m.SHA256Checksum == "" {
		return exists(path)
	}
	file, err := os.Open(path)
	if err != nil {
		return false
	}
	defer file.Close()
	hash := sha256.New()
	_, err = io.Copy(hash, file)
	return err == nil && strings.EqualFold(fmt.Sprintf("%x", hash.Sum(nil)), m.SHA256Checksum)
}

func (cdn ImageCDN) resolve(ctx context.Context, card CardImage) (string, error) {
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

func fetchCDN(ctx context.Context, endpoint string) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, "GET", endpoint, nil)
	if err != nil {
		return nil, err
	}
	resp, err := (&http.Client{Timeout: 35 * time.Second}).Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return nil, fmt.Errorf("CDN returned %s", resp.Status)
	}
	return io.ReadAll(resp.Body)
}

func downloadCDNImage(ctx context.Context, endpoint, dir, stem, checksum string) (string, error) {
	data, err := fetchCDN(ctx, endpoint)
	if err != nil {
		return "", err
	}
	if checksum != "" && !strings.EqualFold(fmt.Sprintf("%x", sha256.Sum256(data)), checksum) {
		return "", fmt.Errorf("original image checksum mismatch")
	}
	var ext string
	switch {
	case bytes.HasPrefix(data, []byte("\xff\xd8\xff")) && (checksum != "" || bytes.HasSuffix(data, []byte("\xff\xd9"))):
		ext = ".jpg"
	case bytes.HasPrefix(data, []byte("\x89PNG\r\n\x1a\n")) && (checksum != "" || bytes.HasSuffix(data, []byte("IEND\xaeB\x60\x82"))):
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
