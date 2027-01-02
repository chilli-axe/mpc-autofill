package images

import (
	"bytes"
	"context"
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
	"time"

	"mpc-autofill/internal/order"
)

const driveCDN = "https://cdn.mpcautofill.com/images/google_drive/"

var driveID = regexp.MustCompile(`^[a-zA-Z0-9_-]+$`)

type imageMetadata struct {
	Name           string
	SHA256Checksum string
}

func (cdn Resolver) metadata(ctx context.Context, card order.Image) (imageMetadata, error) {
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
