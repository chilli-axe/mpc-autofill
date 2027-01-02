package cli

import (
	"errors"
	"fmt"
	"os"
	"strings"

	"github.com/charmbracelet/huh"
	"github.com/charmbracelet/x/term"
	"mpc-autofill/internal/fulfillment"
)

func (p prompt) Credentials() (email, password string, err error) {
	if !term.IsTerminal(os.Stdin.Fd()) {
		return "", "", errors.New("MakePlayingCards sign-in requires an interactive terminal")
	}
	required := func(s string) error {
		if s == "" {
			return errors.New("Required")
		}
		return nil
	}
	// Huh's accessible mode echoes passwords when TERM=dumb.
	err = huh.NewForm(huh.NewGroup(
		huh.NewInput().Title("MakePlayingCards email").Value(&email).Validate(required),
		huh.NewInput().Title("Password").EchoMode(huh.EchoModePassword).Value(&password).Validate(required),
	)).WithAccessible(false).RunWithContext(p.ctx)
	return strings.TrimSpace(email), password, err
}

func (p prompt) ChooseProject(choices []fulfillment.ProjectChoice) (int, error) {
	options := make([]huh.Option[int], len(choices))
	for i, choice := range choices {
		label := fmt.Sprintf("%d. %s", i+1, choice.Label)
		if choice.Page {
			label = choice.Label + " page"
		}
		options[i] = huh.NewOption(label, i)
	}
	var index int
	field := huh.NewSelect[int]().Title("Choose a saved project").Options(options...).Value(&index)
	if err := p.choose(field); err != nil || choices[index].Page {
		return index, err
	}
	var confirmed bool
	confirm := huh.NewConfirm().Title("Edit " + options[index].Key + "? This can replace existing cards.").Value(&confirmed)
	if err := p.choose(confirm); err != nil {
		return 0, err
	}
	if !confirmed {
		return 0, huh.ErrUserAborted
	}
	return index, nil
}
