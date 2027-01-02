package planning

import (
	"fmt"
	"slices"

	"mpc-autofill/internal/order"
)

type Group struct {
	Name string
	order.Printing
	Cards []order.Card
}

func groupOrders(orders []order.Order, combine bool) []Group {
	var groups []Group
	indices := make(map[order.Printing]int)
	for _, o := range orders {
		i, found := indices[o.Printing]
		if !combine || !found {
			indices[o.Printing] = len(groups)
			groups = append(groups, Group{o.Name, o.Printing, slices.Clip(o.Cards)})
			continue
		}
		group := &groups[i]
		group.Name = fmt.Sprintf("Combined %s (%s)", o.Stock, o.Finish())
		group.Cards = append(group.Cards, o.Cards...)
	}
	return groups
}
