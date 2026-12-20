package src

import (
	"bytes"
	"fmt"
	"io"
	"net/http"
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

type statusError int

func (s statusError) Error() string { return fmt.Sprintf("HTTP %d", s) }

func (d *HTTPDriver) request(method, endpoint string, body io.Reader, headers http.Header) ([]byte, *url.URL, error) {
	req, err := http.NewRequestWithContext(d.ctx, method, endpoint, body)
	if err != nil {
		return nil, nil, err
	}
	if headers != nil {
		req.Header = headers
	}
	debug.Printf("%s %s", method, req.URL.Path)
	resp, err := d.client.Do(req)
	if err != nil {
		return nil, nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, nil, statusError(resp.StatusCode)
	}
	data, err := io.ReadAll(resp.Body)
	return data, resp.Request.URL, err
}

func (d *HTTPDriver) getPage(endpoint string) (page, error) {
	data, _, err := d.request("GET", endpoint, nil, nil)
	if err != nil {
		return page{}, err
	}
	return parsePage(data)
}

func (d *HTTPDriver) post(endpoint string, form url.Values, referer string) ([]byte, error) {
	headers := http.Header{"Content-Type": {"application/x-www-form-urlencoded"}}
	if referer != "" {
		headers.Set("Referer", referer)
		headers.Set("Origin", d.site.BaseURL)
	}
	data, _, err := d.request("POST", endpoint, strings.NewReader(form.Encode()), headers)
	return data, err
}
