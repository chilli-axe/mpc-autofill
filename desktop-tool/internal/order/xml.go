package order

import (
	"encoding/xml"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"mpc-autofill/internal/logging"
)

type details struct {
	Quantity int    `xml:"quantity"`
	Stock    string `xml:"stock"`
	Foil     bool   `xml:"foil"`
}

type xmlImage struct {
	ID     string `xml:"id"`
	Source string `xml:"sourceType"`
	Name   string `xml:"name"`
}

type cardEntry struct {
	xmlImage
	Slots string `xml:"slots"`
}

func ReadXML(path string) (Order, error) {
	var raw struct {
		XMLName  xml.Name    `xml:"order"`
		Details  details     `xml:"details"`
		Fronts   []cardEntry `xml:"fronts>card"`
		Backs    []cardEntry `xml:"backs>card"`
		Cardback string      `xml:"cardback"`
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return Order{}, err
	}
	if err = xml.Unmarshal(data, &raw); err != nil {
		return Order{}, fmt.Errorf("Your XML file contains a syntax error so it can't be processed.")
	}
	o := Order{Name: strings.TrimSuffix(filepath.Base(path), filepath.Ext(path)), Printing: Printing{Stock: raw.Details.Stock, Foil: raw.Details.Foil}}
	if raw.Details.Quantity < 1 || raw.Details.Quantity > 1_000_000 {
		return o, fmt.Errorf("invalid order quantity %d", raw.Details.Quantity)
	}
	if o.Stock == "" {
		o.Stock = "(S30) Standard Smooth"
	}
	fronts, err := parseFace("Front", raw.Fronts, raw.Details.Quantity, "")
	if err != nil {
		return o, err
	}
	if raw.Cardback == "" {
		logging.Info.Println("Warning: Your order file did not contain a common cardback image.")
	}
	backs, err := parseFace("Back", raw.Backs, raw.Details.Quantity, strings.Trim(raw.Cardback, " \t\r\n\""))
	if err != nil {
		return o, err
	}
	o.Cards = make([]Card, len(fronts))
	for i := range fronts {
		o.Cards[i] = Card{Front: fronts[i], Back: backs[i]}
	}
	return o, nil
}
