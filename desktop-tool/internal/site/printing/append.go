package printing

import (
	"fmt"

	"mpc-autofill/internal/logging"
	"mpc-autofill/internal/order"
	"mpc-autofill/internal/planning"
)

func appendCards(cards []order.Card, count int) ([]order.Card, error) {
	if count <= 0 || count >= planning.MaxProjectSize {
		return nil, fmt.Errorf("cannot append to project of size %d", count)
	}
	remaining := planning.MaxProjectSize - count
	if len(cards) > remaining {
		logging.Warning.Printf("Cards beyond the project limit of %d will be ignored.", planning.MaxProjectSize)
		cards = cards[:remaining]
	}
	return append(make([]order.Card, count, count+len(cards)), cards...), nil
}
