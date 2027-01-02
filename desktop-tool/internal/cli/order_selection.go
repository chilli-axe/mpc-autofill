package cli

import (
	"errors"

	"github.com/charmbracelet/huh"
)

func (p prompt) SelectOrders(paths []string) ([]string, error) {
	var selected []string
	field := huh.NewMultiSelect[string]().
		Title("Multiple XML files found. Please select any number of them to process.\nSelect files by pressing Space, then confirm your selection by pressing Enter.").
		Options(huh.NewOptions(paths...)...).Value(&selected).
		Validate(func(paths []string) error {
			if len(paths) == 0 {
				return errors.New("Select at least one XML file.")
			}
			return nil
		})
	err := p.choose(field)
	return selected, err
}
