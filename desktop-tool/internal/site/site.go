package site

import (
	"errors"
	"fmt"

	"mpc-autofill/internal/fulfillment"
	"mpc-autofill/internal/order"
)

type Site struct {
	Name               string
	CheckCompatibility func(order.Printing) error
	NewDriver          func(fulfillment.Options) fulfillment.SiteDriver
}

func (s Site) Validate(orders []order.Order) error {
	var issues []error
	for _, o := range orders {
		if err := s.CheckCompatibility(o.Printing); err != nil {
			issues = append(issues, fmt.Errorf("%s: %s: %w", o.Name, s.Name, err))
		}
	}
	return errors.Join(issues...)
}
