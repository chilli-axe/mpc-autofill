package planning

import (
	"fmt"

	"mpc-autofill/internal/order"
)

const MaxProjectSize = 612

type PlannedProject struct {
	Name string
	order.Printing
	Cards []order.Card
}

func (p PlannedProject) Overview() string {
	return fmt.Sprintf("Total of %d cards. %s cardstock (%s).", len(p.Cards), p.Stock, p.Finish())
}
