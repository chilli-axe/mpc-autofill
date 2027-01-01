package src

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func TestPythonOrderFixtures(t *testing.T) {
	o, err := ReadOrder("../../tests/test_order.xml", Sites[0])
	if err != nil {
		t.Fatal(err)
	}
	if o.Quantity != 10 || o.Fronts[0].ID != o.Fronts[8].ID || o.Fronts[0].ID == o.Fronts[9].ID || o.Backs[9].ID == "" || !o.Foil {
		t.Fatalf("unexpected order: %+v", o)
	}
	if _, err = ReadOrder("../../tests/mangled.xml", Sites[0]); err == nil {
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
	if len(parts) != 2 || parts[0].Quantity != 5 || parts[0].Backs[0].ID != "override" || parts[0].Backs[1].ID != "common" {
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
	for _, combine := range []bool{true, false} {
		orders, err := AggregateAndSplitOrders([]CardOrder{standard, linen, foil, standard}, combine, nil)
		if err != nil {
			t.Fatal(err)
		}
		if !combine {
			if len(orders) != 4 {
				t.Fatalf("expected four separate orders, got %d", len(orders))
			}
			continue
		}
		if len(orders) != 3 || orders[0].Details != linen.Details || orders[2].Details != foil.Details || orders[1].Quantity != 6 {
			t.Fatal("mixed incompatible orders", orders)
		}
		if !slices.Equal(orders[1].Fronts[3:], standard.Fronts) || !slices.Equal(orders[1].Backs[3:], standard.Backs) {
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
	if len(parts) != 2 || parts[0].Quantity != 1 || parts[0].Fronts[0].ID != "last" || parts[0].Backs[0].ID != "back" || parts[1].Fronts[611].ID != "first" {
		t.Fatal("incorrect split across project limit")
	}
}
