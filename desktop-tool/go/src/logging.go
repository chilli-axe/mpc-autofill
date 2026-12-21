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
	Info    = log.New(os.Stdout, "", 0)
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
	switch strings.ToUpper(level) {
	case "DEBUG", "NOTSET":
		debug.SetOutput(io.MultiWriter(progressWriter{p, os.Stdout}, file))
		fallthrough
	case "INFO":
		Info.SetOutput(io.MultiWriter(progressWriter{p, os.Stdout}, file))
		fallthrough
	case "WARNING", "WARN":
		warning.SetOutput(io.MultiWriter(progressWriter{p, os.Stderr}, file))
	case "ERROR", "FATAL", "CRITICAL":
	default:
		closeLog()
		return nil, fmt.Errorf("invalid log level %q", level)
	}
	return closeLog, nil
}
