package terminal

import (
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

	"mpc-autofill/internal/logging"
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
	debug, info, warning := logging.Debug.Writer(), logging.Info.Writer(), logging.Warning.Writer()
	restore := func() {
		logging.Debug.SetOutput(debug)
		logging.Info.SetOutput(info)
		logging.Warning.SetOutput(warning)
		closeLog()
	}
	logging.Debug.SetOutput(file)
	logging.Info.SetOutput(file)
	logging.Warning.SetOutput(file)
	output := io.MultiWriter(progressWriter{p, os.Stderr}, file)
	switch strings.ToUpper(level) {
	case "DEBUG", "NOTSET":
		logging.Debug.SetOutput(output)
		fallthrough
	case "INFO":
		logging.Info.SetOutput(output)
		fallthrough
	case "WARNING", "WARN":
		logging.Warning.SetOutput(output)
	case "ERROR", "FATAL", "CRITICAL":
	default:
		restore()
		return nil, fmt.Errorf("invalid log level %q", level)
	}
	return restore, nil
}
