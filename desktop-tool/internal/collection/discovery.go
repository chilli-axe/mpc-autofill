package collection

import (
	"os"
	"path/filepath"
	"strings"
)

func Discover(dir string, files []string) ([]string, error) {
	if dir == "" && len(files) > 0 {
		return files, nil
	}
	if dir == "" {
		dir = "."
	}
	absDir, err := filepath.Abs(dir)
	if err != nil {
		return nil, err
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	named := make(map[string]bool, len(files))
	for _, file := range files {
		path, err := filepath.Abs(file)
		if err != nil {
			return nil, err
		}
		named[path] = true
	}
	paths := files
	for _, entry := range entries {
		if entry.IsDir() || !strings.EqualFold(filepath.Ext(entry.Name()), ".xml") {
			continue
		}
		if !named[filepath.Join(absDir, entry.Name())] {
			paths = append(paths, filepath.Join(dir, entry.Name()))
		}
	}

	return paths, nil
}
