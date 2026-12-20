package src

import (
	"fmt"
	"io"
	"log"
	"os"
	"path/filepath"
	"strings"
)

var (
	debug   = log.New(io.Discard, "[DEBUG] ", log.LstdFlags)
	info    = log.New(os.Stdout, "", 0)
	warning = log.New(os.Stderr, "[WARNING] ", 0)
)

func ConfigureLogs(dir, level string, write bool) (func(), error) {
	var file io.Writer = io.Discard
	closeLog := func() {}
	if write {
		f, err := os.OpenFile(filepath.Join(dir, "autofill_log.txt"), os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0600)
		if err != nil {
			return nil, err
		}
		file = f
		closeLog = func() { f.Close() }
	}
	debug.SetOutput(file)
	info.SetOutput(file)
	warning.SetOutput(file)
	switch strings.ToUpper(level) {
	case "DEBUG", "NOTSET":
		debug.SetOutput(io.MultiWriter(os.Stdout, file))
		fallthrough
	case "INFO":
		info.SetOutput(io.MultiWriter(os.Stdout, file))
		fallthrough
	case "WARNING", "WARN":
		warning.SetOutput(io.MultiWriter(os.Stderr, file))
	case "ERROR", "FATAL", "CRITICAL":
	default:
		closeLog()
		return nil, fmt.Errorf("invalid log level %q", level)
	}
	return closeLog, nil
}
