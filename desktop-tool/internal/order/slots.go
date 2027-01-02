package order

import (
	"fmt"
	"strconv"
	"strings"

	"mpc-autofill/internal/logging"
)

func parseFace(face string, entries []cardEntry, quantity int, fill string) ([]Image, error) {
	slots := make([]Image, quantity)
	for _, card := range entries {
		card.ID = strings.Trim(card.ID, " \t\r\n\"")
		if card.ID == "" {
			return nil, fmt.Errorf("missing image ID for slots %s", card.Slots)
		}
		for _, raw := range strings.Split(strings.Trim(strings.TrimSpace(card.Slots), "[]"), ",") {
			i, err := strconv.Atoi(strings.TrimSpace(raw))
			if err != nil || i < 0 || i >= quantity {
				return nil, fmt.Errorf("invalid slot %q for %d cards", raw, quantity)
			}
			if slots[i].ID != "" && slots[i].ID != card.ID {
				return nil, fmt.Errorf("conflicting images for slot %d", i)
			}
			slots[i] = Image{ID: card.ID, Source: card.Source, Name: card.Name}
		}
	}
	var missing []int
	for i, slot := range slots {
		if slot.ID == "" {
			if fill != "" {
				slots[i] = Image{ID: fill}
			} else {
				missing = append(missing, i)
			}
		}
	}
	if len(missing) == quantity {
		return nil, fmt.Errorf("%s has no images!", face)
	}
	if len(missing) > 0 {
		logging.Info.Printf("Warning - the following slots are empty in your order for the %s face: %v", face, missing)
	}
	return slots, nil
}
