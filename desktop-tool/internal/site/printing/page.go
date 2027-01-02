package printing

import (
	"bytes"
	"fmt"
	"net/url"
	"strconv"
	"strings"

	"golang.org/x/net/html"
)

type page struct {
	fields  map[string]string
	hidden  url.Values
	options map[string]map[string]string
}

func parsePage(data []byte) (page, error) {
	doc, err := html.Parse(bytes.NewReader(data))
	if err != nil {
		return page{}, err
	}
	p := page{map[string]string{}, url.Values{}, map[string]map[string]string{}}
	var visit func(*html.Node, string)
	visit = func(n *html.Node, selectID string) {
		if n.Type == html.ElementNode {
			var id, name, value, kind string
			for _, a := range n.Attr {
				switch a.Key {
				case "id":
					id = a.Val
				case "name":
					name = a.Val
				case "value":
					value = a.Val
				case "type":
					kind = a.Val
				}
			}
			switch n.Data {
			case "input":
				if id != "" {
					p.fields[id] = value
				}
				if kind == "hidden" && name != "" {
					p.hidden.Set(name, value)
				}
			case "select":
				selectID = id
				p.options[id] = map[string]string{}
			case "option":
				if selectID != "" {
					label := ""
					if n.FirstChild != nil {
						label = strings.TrimSpace(n.FirstChild.Data)
					}
					p.options[selectID][value] = label
				}
			}
		}
		for child := n.FirstChild; child != nil; child = child.NextSibling {
			visit(child, selectID)
		}
	}
	visit(doc, "")
	return p, nil
}

func (p page) bracket(id string, quantity int) (string, error) {
	best := 0
	for value := range p.options[id] {
		n, err := strconv.Atoi(value)
		if err == nil && n >= quantity && (best == 0 || n < best) {
			best = n
		}
	}
	if best == 0 {
		return "", fmt.Errorf("no %s option fits %d cards", id, quantity)
	}
	return strconv.Itoa(best), nil
}
