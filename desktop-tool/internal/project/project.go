package project

import "mpc-autofill/internal/order"

type Project struct {
	Name, Site string
	Quantity   int
	order.Printing
	ReviewURL string
}
