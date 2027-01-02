package images

import (
	"bytes"
	"crypto/sha1"
	"fmt"
	"io"
	"os"
)

func Identity(path string) (string, error) {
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
