package collection

import (
	"fmt"
	"path/filepath"
	"strings"

	"mpc-autofill/internal/logging"
	"mpc-autofill/internal/order"
)

func ReadOrders(paths []string) ([]order.Order, error) {
	var orders []order.Order
	for _, path := range paths {
		logging.Info.Printf("Parsing XML file %s...", strings.TrimSuffix(filepath.Base(path), filepath.Ext(path)))
		parsed, err := order.ReadXML(path)
		if err != nil {
			return nil, fmt.Errorf("%s: %w", path, err)
		}
		orders = append(orders, parsed)
	}
	return orders, nil
}
