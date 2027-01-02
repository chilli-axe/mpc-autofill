package printing

import (
	"os"
	"path/filepath"
	"testing"

	"mpc-autofill/internal/order"
	"mpc-autofill/internal/planning"
)

func TestCombineSplitAppend(t *testing.T) {
	path := filepath.Join(t.TempDir(), "sample.xml")
	data := `<order><details><quantity>3</quantity></details>
 <fronts><card><id>f</id><slots>[0, 1, 2]</slots></card></fronts>
 <backs><card><id>override</id><slots>1</slots></card></backs><cardback>common</cardback></order>`
	if err := os.WriteFile(path, []byte(data), 0600); err != nil {
		t.Fatal(err)
	}
	o, err := order.ReadXML(path)
	if err != nil {
		t.Fatal(err)
	}
	orders := make([]order.Order, 205)
	for i := range orders {
		orders[i] = o
	}
	parts, err := planning.Plan(orders, planning.Options{Combine: true, Splits: []int{610, 5}}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(parts) != 2 || len(parts[0].Cards) != 610 || len(parts[1].Cards) != 5 || parts[1].Cards[0].Back.ID != "override" || parts[1].Cards[1].Back.ID != "common" {
		t.Fatalf("incorrect split")
	}
	appended, err := appendCards(o.Cards, 610)
	if err != nil || len(appended) != 612 || appended[609].Back.ID != "" || appended[611].Back.ID != "override" {
		t.Fatalf("append: %v", err)
	}
	if _, err = appendCards(o.Cards, 612); err == nil {
		t.Fatal("appended to full project")
	}
}
