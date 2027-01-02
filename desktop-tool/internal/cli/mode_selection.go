package cli

import (
	"github.com/charmbracelet/huh"
	"mpc-autofill/internal/fulfillment"
)

func (p prompt) ChooseMode() (fulfillment.Mode, error) {
	choice := fulfillment.New
	err := p.choose(huh.NewSelect[fulfillment.Mode]().
		Title("How would you like to upload this order?").
		Options(
			huh.NewOption("Create a new project (default)", fulfillment.New),
			huh.NewOption("Add more cards to an existing project", fulfillment.Append),
			huh.NewOption("Continue editing an existing project", fulfillment.Continue),
		).Value(&choice))
	return choice, err
}
