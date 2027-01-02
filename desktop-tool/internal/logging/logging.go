package logging

import (
	"io"
	"log"
	"os"
)

var (
	Debug   = log.New(io.Discard, "[DEBUG] ", log.LstdFlags)
	Info    = log.New(os.Stderr, "", 0)
	Warning = log.New(os.Stderr, "[WARNING] ", 0)
)
