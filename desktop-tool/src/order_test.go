package src

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func TestPythonOrderFixtures(t *testing.T) {
	o, err := ReadOrder("testdata/test_order.xml", Sites[0])
	if err != nil {
		t.Fatal(err)
	}
	if o.Quantity != 10 || o.Fronts[0].ID != o.Fronts[8].ID || o.Fronts[0].ID == o.Fronts[9].ID || o.Backs[9].ID == "" || !o.Foil {
		t.Fatalf("unexpected order: %+v", o)
	}
	if _, err = ReadOrder("testdata/mangled.xml", Sites[0]); err == nil {
		t.Fatal("accepted malformed order")
	}
}

func TestCombineSplitAppend(t *testing.T) {
	path := filepath.Join(t.TempDir(), "sample.xml")
	data := `<order><details><quantity>3</quantity></details>
 <fronts><card><id>f</id><slots>[0, 1, 2]</slots></card></fronts>
 <backs><card><id>override</id><slots>1</slots></card></backs><cardback>common</cardback></order>`
	if err := os.WriteFile(path, []byte(data), 0600); err != nil {
		t.Fatal(err)
	}
	o, err := ReadOrder(path, Sites[0])
	if err != nil {
		t.Fatal(err)
	}
	orders := make([]CardOrder, 205)
	for i := range orders {
		orders[i] = o
	}
	parts, err := AggregateAndSplitOrders(orders, true, func(total Details) ([]int, error) { return []int{610, 5}, nil })
	if err != nil {
		t.Fatal(err)
	}
	if len(parts) != 2 || parts[0].Quantity != 610 || parts[1].Quantity != 5 || parts[1].Backs[0].ID != "override" || parts[1].Backs[1].ID != "common" {
		t.Fatalf("incorrect split")
	}
	appended, err := o.AppendTo(610)
	if err != nil || appended.Quantity != 612 || appended.Backs[609].ID != "" || appended.Backs[611].ID != "override" {
		t.Fatalf("append: %v", err)
	}
	if _, err = o.AppendTo(612); err == nil {
		t.Fatal("appended to full project")
	}
}

func TestOrderValidation(t *testing.T) {
	for _, tc := range []struct {
		name, from, to, message string
	}{
		{"stock", "(S30) Standard Smooth", "Unknown", "not supported"},
		{"foil plastic", "(S30) Standard Smooth</stock>", "(P10) Plastic</stock><foil>true</foil>", "not supported in foil"},
		{"empty fronts", "fronts", "other", "Front has no images"},
		{"empty backs", "<cardback>test_image.png</cardback>", "", "Back has no images"},
		{"missing id", "<id>test_image.png</id>", "", "missing image ID"},
		{"overlap", "1,2", "0,1,2", "conflicting images"},
		{"negative", "1,2", "-1,2", "invalid slot"},
		{"out of range", "1,2", "1,3", "invalid slot"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "order.xml")
			data := strings.ReplaceAll(guestOrders[0].xml, tc.from, tc.to)
			if err := os.WriteFile(path, []byte(data), 0600); err != nil {
				t.Fatal(err)
			}
			if _, err := ReadOrder(path, Sites[0]); err == nil || !strings.Contains(err.Error(), tc.message) {
				t.Fatalf("expected %q, got %v", tc.message, err)
			}
		})
	}
}

func TestOrderGrouping(t *testing.T) {
	standard := readTestOrder(t, Sites[0], guestOrders[0].xml)
	linen := readTestOrder(t, Sites[0], guestOrders[1].xml)
	foil := standard
	foil.Foil = true
	inputs := []CardOrder{standard, linen, foil, standard}
	for _, combine := range []bool{true, false} {
		orders, err := AggregateAndSplitOrders(inputs, combine, nil)
		if err != nil {
			t.Fatal(err)
		}
		if !combine {
			if !slices.EqualFunc(orders, inputs, func(a, b CardOrder) bool { return a.Details == b.Details }) {
				t.Fatal("expected separate orders in input order", orders)
			}
			continue
		}
		if len(orders) != 3 || orders[0].Quantity != 6 || orders[1].Details != linen.Details || orders[2].Details != foil.Details {
			t.Fatal("mixed incompatible orders", orders)
		}
		if !slices.Equal(orders[0].Fronts[3:], standard.Fronts) || !slices.Equal(orders[0].Backs[3:], standard.Backs) {
			t.Fatal("wrong slot offsets")
		}
	}
}

func TestSingleOversizedOrder(t *testing.T) {
	order := CardOrder{Details: Details{Quantity: 613}, Fronts: make([]CardImage, 613), Backs: make([]CardImage, 613)}
	order.Fronts[611].ID = "first"
	order.Fronts[612].ID = "last"
	order.Backs[612].ID = "back"
	parts, err := AggregateAndSplitOrders([]CardOrder{order}, false, func(Details) ([]int, error) { return []int{612, 1}, nil })
	if err != nil {
		t.Fatal(err)
	}
	if len(parts) != 2 || parts[0].Quantity != 612 || parts[1].Quantity != 1 {
		t.Fatal("expected projects of 612 cards then 1 card")
	}
	if parts[0].Fronts[611].ID != "first" || parts[1].Fronts[0].ID != "last" || parts[1].Backs[0].ID != "back" {
		t.Fatal("incorrect split across project limit")
	}
}
