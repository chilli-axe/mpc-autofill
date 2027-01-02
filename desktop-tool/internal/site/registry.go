package site

import (
	"fmt"
	"strings"
)

type Registry []Site

func (r Registry) Lookup(name string) (Site, error) {
	for _, s := range r {
		if strings.EqualFold(name, s.Name) {
			return s, nil
		}
	}
	return Site{}, fmt.Errorf("unknown site %q", name)
}
