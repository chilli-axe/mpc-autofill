package planning

import (
	"errors"
	"fmt"

	"mpc-autofill/internal/order"
)

type Options struct {
	Combine   bool
	SplitSize int
	Splits    []int
}

type ChooseSplits func(Group) ([]int, error)

func Plan(orders []order.Order, options Options, choose ChooseSplits) ([]PlannedProject, error) {
	groups := groupOrders(orders, options.Combine)
	if options.Splits != nil {
		if len(groups) != 1 {
			return nil, errors.New("--splits requires exactly one order group after combining")
		}
		return groups[0].split(options.Splits)
	}
	if options.SplitSize < 0 || options.SplitSize > MaxProjectSize {
		return nil, fmt.Errorf("invalid split size %d", options.SplitSize)
	}
	var projects []PlannedProject
	for _, group := range groups {
		total := len(group.Cards)
		var sizes []int
		switch {
		case options.SplitSize > 0:
			sizes = splitSizes(total, options.SplitSize)
		case total > MaxProjectSize && choose != nil:
			var err error
			sizes, err = choose(group)
			if err != nil {
				return nil, err
			}
		default:
			sizes = DefaultSizes(total)
		}
		parts, err := group.split(sizes)
		if err != nil {
			return nil, err
		}
		projects = append(projects, parts...)
	}
	return projects, nil
}
