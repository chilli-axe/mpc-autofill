package printing

import (
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"

	"mpc-autofill/internal/logging"
)

type statusError int

func (s statusError) Error() string { return fmt.Sprintf("HTTP %d", s) }

func (d *editor) request(method, endpoint string, body io.Reader, headers http.Header) ([]byte, *url.URL, error) {
	req, err := http.NewRequestWithContext(d.ctx, method, endpoint, body)
	if err != nil {
		return nil, nil, err
	}
	if headers != nil {
		req.Header = headers
	}
	logging.Debug.Printf("%s %s", method, req.URL.Path)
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

func (d *editor) getPage(endpoint string) (page, error) {
	data, _, err := d.request("GET", endpoint, nil, nil)
	if err != nil {
		return page{}, err
	}
	return parsePage(data)
}

func (d *editor) post(endpoint string, form url.Values, referer string) ([]byte, error) {
	headers := http.Header{"Content-Type": {"application/x-www-form-urlencoded"}}
	if referer != "" {
		headers.Set("Referer", referer)
		headers.Set("Origin", d.site.BaseURL)
	}
	data, _, err := d.request("POST", endpoint, strings.NewReader(form.Encode()), headers)
	return data, err
}
