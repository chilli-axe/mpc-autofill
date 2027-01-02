package planning

import "fmt"

func DefaultSizes(total int) []int { return splitSizes(total, MaxProjectSize) }

func splitSizes(total, limit int) []int {
	var sizes []int
	for left := total; left > 0; left -= limit {
		sizes = append(sizes, min(left, limit))
	}
	return sizes
}

func (g Group) split(sizes []int) ([]PlannedProject, error) {
	var projects []PlannedProject
	cards := g.Cards
	for _, n := range sizes {
		if n < 1 || n > MaxProjectSize {
			return nil, fmt.Errorf("invalid split size %d", n)
		}
		if n > len(cards) {
			return nil, fmt.Errorf("split sizes must sum to %d", len(g.Cards))
		}
		projects = append(projects, PlannedProject{g.Name, g.Printing, cards[:n:n]})
		cards = cards[n:]
	}
	if len(cards) > 0 {
		return nil, fmt.Errorf("split sizes must sum to %d", len(g.Cards))
	}
	return projects, nil
}
