package terminal

import (
	"fmt"
	"os"
	"strings"

	tea "github.com/charmbracelet/bubbletea"
	"github.com/charmbracelet/x/term"
	"mpc-autofill/internal/fulfillment"
)

type progressWriter struct {
	p   *Progress
	out *os.File
}

func (w progressWriter) Write(data []byte) (int, error) {
	if w.p.program == nil || !term.IsTerminal(w.out.Fd()) {
		return w.out.Write(data)
	}
	// Send synchronously so the last message is queued before Quit.
	w.p.program.Send(tea.Println(strings.TrimSuffix(string(data), "\n"))())
	return len(data), nil
}

func (p *Progress) PrintResult(result fulfillment.Result) {
	if result.SkippedImages > 0 {
		fmt.Fprintf(progressWriter{p, os.Stderr}, "Warning: %d images were skipped. Review missing slots before ordering.\n", result.SkippedImages)
	}
	fmt.Fprintf(progressWriter{p, os.Stdout}, "Review or share your project (anyone with the link can edit it): %s\n", result.ReviewURL)
}
