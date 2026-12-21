package src

import (
	"encoding/xml"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
)

type Details struct {
	Quantity int    `xml:"quantity"`
	Stock    string `xml:"stock"`
	Foil     bool   `xml:"foil"`
}

type CardImage struct {
	ID     string `xml:"id"`
	Source string `xml:"sourceType"`
	Name   string `xml:"name"`
}

type cardEntry struct {
	CardImage
	Slots string `xml:"slots"`
}

type CardOrder struct {
	Name string
	Details
	Fronts, Backs []CardImage
}

func parseFace(face string, entries []cardEntry, quantity int, fill string) ([]CardImage, error) {
	slots := make([]CardImage, quantity)
	for _, card := range entries {
		card.ID = strings.Trim(card.ID, " \t\r\n\"")
		if card.ID == "" {
			return nil, fmt.Errorf("missing image ID for slots %s", card.Slots)
		}
		for _, raw := range strings.Split(strings.Trim(strings.TrimSpace(card.Slots), "[]"), ",") {
			i, err := strconv.Atoi(strings.TrimSpace(raw))
			if err != nil || i < 0 || i >= quantity {
				return nil, fmt.Errorf("invalid slot %q for %d cards", raw, quantity)
			}
			if slots[i].ID != "" && slots[i].ID != card.ID {
				return nil, fmt.Errorf("conflicting images for slot %d", i)
			}
			slots[i] = card.CardImage
		}
	}
	var missing []int
	for i, slot := range slots {
		if slot.ID == "" {
			if fill != "" {
				slots[i] = CardImage{ID: fill}
			} else {
				missing = append(missing, i)
			}
		}
	}
	if len(missing) == quantity {
		return nil, fmt.Errorf("%s has no images!", face)
	}
	if len(missing) > 0 {
		Info.Printf("Warning - the following slots are empty in your order for the %s face: %v", face, missing)
	}
	return slots, nil
}

func ReadOrder(path string, site TargetSite) (CardOrder, error) {
	var raw struct {
		XMLName  xml.Name    `xml:"order"`
		Details  Details     `xml:"details"`
		Fronts   []cardEntry `xml:"fronts>card"`
		Backs    []cardEntry `xml:"backs>card"`
		Cardback string      `xml:"cardback"`
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return CardOrder{}, err
	}
	if err = xml.Unmarshal(data, &raw); err != nil {
		return CardOrder{}, fmt.Errorf("Your XML file contains a syntax error so it can't be processed. Press Enter to exit.")
	}
	o := CardOrder{Name: strings.TrimSuffix(filepath.Base(path), filepath.Ext(path)), Details: raw.Details}
	if o.Quantity < 1 || o.Quantity > 1_000_000 {
		return o, fmt.Errorf("invalid order quantity %d", o.Quantity)
	}
	if o.Stock == "" {
		o.Stock = "(S30) Standard Smooth"
	}
	if site.Stocks[o.Stock] == "" {
		return o, fmt.Errorf("Order cardstock %s not supported!", o.Stock)
	}
	if o.Stock == "(P10) Plastic" && o.Foil {
		return o, fmt.Errorf("Order cardstock %s is not supported in foil!", o.Stock)
	}
	o.Fronts, err = parseFace("Front", raw.Fronts, o.Quantity, "")
	if err != nil {
		return o, err
	}
	if raw.Cardback == "" {
		Info.Println("Warning: Your order file did not contain a common cardback image.")
	}
	o.Backs, err = parseFace("Back", raw.Backs, o.Quantity, strings.Trim(raw.Cardback, " \t\r\n\""))
	return o, err
}

func (o CardOrder) AppendTo(count int) (CardOrder, error) {
	if count <= 0 || count >= ProjectMaxSize {
		return o, fmt.Errorf("cannot append to project of size %d", count)
	}
	if o.Quantity+count > ProjectMaxSize {
		warning.Printf("Cards beyond the project limit of %d will be ignored.", ProjectMaxSize)
	}
	n := min(o.Quantity, ProjectMaxSize-count)
	o.Quantity = count + n
	o.Fronts = append(make([]CardImage, count), o.Fronts[:n]...)
	o.Backs = append(make([]CardImage, count), o.Backs[:n]...)
	return o, nil
}

func AggregateAndSplitOrders(orders []CardOrder, combine bool, sizes func(Details) ([]int, error)) ([]CardOrder, error) {
	var groups, projects []CardOrder
	for _, order := range orders {
		var group *CardOrder
		if combine {
			for i := range groups {
				if groups[i].Stock == order.Stock && groups[i].Foil == order.Foil {
					group = &groups[i]
					break
				}
			}
		}
		if group == nil {
			groups = append(groups, order)
			continue
		}
		finish := "nonfoil"
		if order.Foil {
			finish = "foil"
		}
		group.Name = fmt.Sprintf("Combined %s (%s)", order.Stock, finish)
		group.Quantity += order.Quantity
		group.Fronts = append(group.Fronts, order.Fronts...)
		group.Backs = append(group.Backs, order.Backs...)
	}
	for _, order := range groups {
		if order.Quantity <= ProjectMaxSize {
			projects = append(projects, order)
			continue
		}
		parts, err := sizes(order.Details)
		if err != nil {
			return nil, err
		}
		start := 0
		for _, n := range parts {
			if n < 1 || n > ProjectMaxSize || n > order.Quantity-start {
				return nil, fmt.Errorf("invalid split size %d", n)
			}
			part := order
			part.Quantity = n
			part.Fronts = order.Fronts[start : start+n]
			part.Backs = order.Backs[start : start+n]
			projects = append(projects, part)
			start += n
		}
		if start != order.Quantity {
			return nil, fmt.Errorf("split sizes must sum to %d", order.Quantity)
		}
	}
	sort.SliceStable(projects, func(i, j int) bool {
		a, b := projects[i], projects[j]
		if a.Stock != b.Stock {
			return a.Stock < b.Stock
		}
		if a.Foil != b.Foil {
			return !a.Foil
		}
		return a.Quantity < b.Quantity
	})
	return projects, nil
}

func (o CardOrder) Overview() string {
	finish := "nonfoil"
	if o.Foil {
		finish = "foil"
	}
	return fmt.Sprintf("Total of %d cards. %s cardstock (%s).", o.Quantity, o.Stock, finish)
}
