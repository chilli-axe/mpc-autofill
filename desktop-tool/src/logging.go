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
	Info    = log.New(os.Stderr, "", 0)
	warning = log.New(os.Stderr, "[WARNING] ", 0)
)

func (p *Progress) ConfigureLogs(dir, level string, write bool) (func(), error) {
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
	Info.SetOutput(file)
	warning.SetOutput(file)
	output := io.MultiWriter(progressWriter{p, os.Stderr}, file)
	switch strings.ToUpper(level) {
	case "DEBUG", "NOTSET":
		debug.SetOutput(output)
		fallthrough
	case "INFO":
		Info.SetOutput(output)
		fallthrough
	case "WARNING", "WARN":
		warning.SetOutput(output)
	case "ERROR", "FATAL", "CRITICAL":
	default:
		closeLog()
		return nil, fmt.Errorf("invalid log level %q", level)
	}
	return closeLog, nil
}
