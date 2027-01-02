package planning

import (
	"slices"
	"testing"

	"mpc-autofill/internal/order"
)

func TestOrderGrouping(t *testing.T) {
	standard := order.Order{Printing: order.Printing{Stock: "smooth"}, Cards: []order.Card{{Front: order.Image{ID: "a"}, Back: order.Image{ID: "b"}}}}
	linen, foil, last := standard, standard, standard
	linen.Stock = "linen"
	foil.Foil = true
	last.Cards = []order.Card{{Front: order.Image{ID: "c"}, Back: order.Image{ID: "d"}}}
	inputs := []order.Order{standard, linen, foil, last}
	separate := groupOrders(inputs, false)
	if len(separate) != len(inputs) {
		t.Fatal(separate)
	}
	for i, g := range separate {
		if g.Printing != inputs[i].Printing || !slices.Equal(g.Cards, inputs[i].Cards) {
			t.Fatal(separate)
		}
	}
	groups := groupOrders(inputs, true)
	if len(groups) != 3 || groups[1].Printing != linen.Printing || groups[2].Printing != foil.Printing || !slices.Equal(groups[0].Cards, []order.Card{standard.Cards[0], last.Cards[0]}) {
		t.Fatal(groups)
	}
}

func TestSingleOversizedOrder(t *testing.T) {
	cards := make([]order.Card, 613)
	cards[611].Front.ID = "first"
	cards[612].Front.ID = "last"
	cards[612].Back.ID = "back"
	plans, err := Plan([]order.Order{{Cards: cards}}, Options{}, nil)
	if err != nil || len(plans) != 2 || !slices.Equal(plans[0].Cards, cards[:612]) || !slices.Equal(plans[1].Cards, cards[612:]) {
		t.Fatal(err)
	}
}

func TestSplitChoice(t *testing.T) {
	orders := []order.Order{{Cards: make([]order.Card, 400)}, {Cards: make([]order.Card, 300)}}
	calls := 0
	choose := func(g Group) ([]int, error) { calls++; return []int{350, 350}, nil }
	for _, opts := range []Options{{Combine: true}, {Combine: true, SplitSize: 400}, {Combine: true, Splits: []int{300, 400}}, {}} {
		projects, err := Plan(orders, opts, choose)
		if err != nil || len(projects) != 2 {
			t.Fatal(err)
		}
	}
	if calls != 1 {
		t.Fatalf("got %d prompts", calls)
	}
}
