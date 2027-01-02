package cli

import (
	"fmt"
	"os"
	"strings"

	"github.com/charmbracelet/huh"
	"mpc-autofill/internal/logging"
	"mpc-autofill/internal/planning"
)

func (p prompt) ChooseSplits(details planning.Group) ([]int, error) {
	total := len(details.Cards)
	finish := "non-foil"
	if details.Foil {
		finish = "foil"
	}
	question := fmt.Sprintf("Your project/s with cardstock %s (%s)\ncontain %d cards, which exceeds the maximum project size of %d.\nHow should the project/s be split to fit within %d cards at most?", details.Stock, finish, total, planning.MaxProjectSize, planning.MaxProjectSize)
	custom := false
	err := p.choose(huh.NewSelect[bool]().Title(question).Options(
		huh.NewOption(fmt.Sprintf("Split every %d cards", planning.MaxProjectSize), false),
		huh.NewOption("Let me specify how to split the cards", true),
	).Value(&custom))
	if err != nil {
		return nil, err
	}
	var sizes []int
	if custom {
		for {
			input, err := p.ask(fmt.Sprintf("Enter a comma-separated list of project sizes (each up to %d) that sum to %d and press Enter. ", planning.MaxProjectSize, total))
			if err != nil {
				return nil, err
			}
			sizes, err = parseSizes(input)
			sum := 0
			for _, size := range sizes {
				sum += size
			}
			if err == nil && sum == total {
				break
			}
			fmt.Fprintf(os.Stderr, "There was a problem with your proposed splits (perhaps they didn't sum to %d); please try again.\n", total)
		}
	} else {
		sizes = planning.DefaultSizes(total)
	}
	descriptions := make([]string, len(sizes))
	for i, n := range sizes {
		descriptions[i] = fmt.Sprintf("Project %d: %d cards", i+1, n)
	}
	logging.Info.Printf("The tool will produce %d projects! They'll be sized as follows:\n%s", len(sizes), strings.Join(descriptions, ", "))
	return sizes, nil
}
