package printing

import (
	"strings"
	"testing"

	"mpc-autofill/internal/order"
)

func TestCompatibility(t *testing.T) {
	smooth := order.Order{Name: "smooth", Printing: order.Printing{Stock: "(S27) Smooth"}}
	plastic := order.Order{Name: "plastic", Printing: order.Printing{Stock: "(P10) Plastic", Foil: true}}
	unknown := order.Order{Name: "unknown", Printing: order.Printing{Stock: "Unknown"}}
	if err := MakePlayingCards.CheckCompatibility(smooth.Printing); err != nil {
		t.Fatal(err)
	}
	for _, target := range Sites()[1:] {
		err := target.Validate([]order.Order{smooth, plastic, unknown})
		if err == nil {
			t.Fatalf("%s accepted incompatible orders", target.Name)
		}
		for _, want := range []string{"smooth", "not supported in foil", "plastic", "unknown", target.Name} {
			if !strings.Contains(err.Error(), want) {
				t.Errorf("missing %q in %v", want, err)
			}
		}
	}
}
