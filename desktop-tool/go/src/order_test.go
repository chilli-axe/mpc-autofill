package src

import (
	"os"
	"path/filepath"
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
