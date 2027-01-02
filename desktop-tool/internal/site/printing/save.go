package printing

import (
	"encoding/xml"
	"fmt"
	"net/url"
	"regexp"
)

var savedProjectID = regexp.MustCompile(`^[0-9a-fA-F]{32}$`)

func (d *editor) postDesign(action string, form url.Values) (string, error) {
	data, err := d.post(d.url("design/dn_"+action+".aspx"), form, "")
	if err != nil {
		return "", err
	}
	var response struct{ Value string }
	if err = xml.Unmarshal(data, &response); err != nil {
		return "", fmt.Errorf("%s: %w", action, err)
	}
	value := response.Value
	switch action {
	case "product_analysis_photo":
		if value != "" {
			return value, nil
		}
	case "project_save":
		if value == "SUCCESS" || savedProjectID.MatchString(value) {
			return value, nil
		}
	case "keep_transition_data":
		if value == "SUCCESS" {
			return value, nil
		}
	}
	return "", fmt.Errorf("%s failed: %s", action, value)
}

func (d *editor) persistDesign() error {
	_, err := d.postDesign("keep_transition_data", d.face.form())
	return err
}

func (d *editor) saveToAccount() error {
	if err := d.persistDesign(); err != nil {
		return err
	}
	_, err := d.postDesign("project_save", url.Values{"name": {d.projectName}})
	return err
}
