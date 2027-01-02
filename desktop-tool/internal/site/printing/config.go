package printing

import (
	"fmt"

	"mpc-autofill/internal/order"
)

type Config struct {
	Name, BaseURL, StartingRoute string
	SupportsFoil                 bool
	Stocks                       map[string]string
	CreationParams               map[string]string
	ReuseURL                     string
}

func (s Config) CheckCompatibility(p order.Printing) error {
	if s.Stocks[p.Stock] == "" {
		return fmt.Errorf("Order cardstock %s not supported!", p.Stock)
	}
	if p.Stock == "(P10) Plastic" && p.Foil {
		return fmt.Errorf("Order cardstock %s is not supported in foil!", p.Stock)
	}
	return nil
}
