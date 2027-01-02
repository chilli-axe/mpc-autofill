package cli

import (
	"bufio"
	"context"
	"fmt"
	"io"
	"os"
	"strings"

	"github.com/charmbracelet/huh"
	"mpc-autofill/internal/logging"
	"mpc-autofill/internal/site"
)

type prompt struct {
	ctx context.Context
	*bufio.Scanner
	sites site.Registry
}

func (p prompt) ask(message string) (string, error) {
	fmt.Fprint(os.Stderr, message)
	scanned := make(chan bool, 1)
	go func() { scanned <- p.Scan() }()
	select {
	case <-p.ctx.Done():
		return "", p.ctx.Err()
	case ok := <-scanned:
		if !ok {
			if err := p.Err(); err != nil {
				return "", err
			}
			return "", io.EOF
		}
	}
	return strings.TrimSpace(p.Text()), nil
}

func (p prompt) choose(field huh.Field) error {
	return huh.NewForm(huh.NewGroup(field)).RunWithContext(p.ctx)
}

func (p prompt) Pause(save bool) error {
	if save {
		logging.Info.Println("Please add this project to your cart before continuing.")
	}
	_, err := p.ask("Press Enter to continue with auto-filling the next project.\n")
	return err
}

func (p prompt) Finish() error {
	_, err := p.ask("If this software has brought you joy and you'd like to throw a few bucks my way,\nyou can find my tip jar here: https://www.buymeacoffee.com/chilli.axe Thank you!\n\nPress Enter to exit. Your browser window will remain open.\n")
	if err == io.EOF {
		return nil
	}
	return err
}
