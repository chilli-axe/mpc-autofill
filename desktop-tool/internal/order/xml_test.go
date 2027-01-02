package order

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestPythonOrderFixtures(t *testing.T) {
	o, err := ReadXML("../../testdata/test_order.xml")
	if err != nil {
		t.Fatal(err)
	}
	if len(o.Cards) != 10 || o.Cards[0].Front.ID != o.Cards[8].Front.ID || o.Cards[0].Front.ID == o.Cards[9].Front.ID || o.Cards[9].Back.ID == "" || !o.Foil {
		t.Fatalf("unexpected order: %+v", o)
	}
	if _, err = ReadXML("../../testdata/mangled.xml"); err == nil {
		t.Fatal("accepted malformed order")
	}
}

func TestOrderValidation(t *testing.T) {
	for _, tc := range []struct {
		name, from, to, message string
	}{
		{"empty fronts", "fronts", "other", "Front has no images"},
		{"empty backs", "<cardback>test_image.png</cardback>", "", "Back has no images"},
		{"missing id", "<id>test_image.png</id>", "", "missing image ID"},
		{"overlap", "1,2", "0,1,2", "conflicting images"},
		{"negative", "1,2", "-1,2", "invalid slot"},
		{"out of range", "1,2", "1,3", "invalid slot"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "order.xml")
			data := strings.ReplaceAll(`<order>
		<details><quantity>3</quantity><stock>(S30) Standard Smooth</stock></details>
		<fronts>
			<card><id>test_image.png</id><slots>0</slots></card>
			<card><id>Simple Lotus.png</id><slots>1,2</slots></card>
		</fronts>
		<cardback>test_image.png</cardback>
	</order>`, tc.from, tc.to)
			if err := os.WriteFile(path, []byte(data), 0600); err != nil {
				t.Fatal(err)
			}
			if _, err := ReadXML(path); err == nil || !strings.Contains(err.Error(), tc.message) {
				t.Fatalf("expected %q, got %v", tc.message, err)
			}
		})
	}
}
