package printing

import (
	"fmt"
	"net/url"

	"mpc-autofill/internal/logging"
	"mpc-autofill/internal/planning"
)

func (d *editor) createProject(o planning.PlannedProject) (string, error) {
	p, err := d.getPage(d.site.BaseURL + "/" + d.site.StartingRoute)
	if err != nil {
		return "", err
	}
	pcs, err := p.bracket("dro_choosesize", len(o.Cards))
	if err != nil {
		return "", err
	}
	var stock string
	for value, label := range p.options["dro_paper_type"] {
		if label == d.site.Stocks[o.Stock] {
			stock = value
		}
	}
	if stock == "" || p.fields["hidd_itemid"] == "" {
		return "", fmt.Errorf("cannot find product or stock %q on %s", o.Stock, d.site.Name)
	}
	params := url.Values{"itemid": {p.fields["hidd_itemid"]}, "attachno": {stock}, "pcs": {pcs}, "qty": {"1"}}
	for key, value := range d.site.CreationParams {
		params.Set(key, value)
	}
	if o.Foil {
		if d.site.SupportsFoil {
			params.Set("producteffectno", "EF_055")
		} else {
			logging.Warning.Printf("%s does not support foil. Creating a non-foil project.", d.site.Name)
		}
	}
	_, final, err := d.request("GET", d.site.BaseURL+"/products/pro_item_process_flow.aspx?"+params.Encode(), nil, nil)
	if err != nil {
		return "", err
	}
	id := final.Query().Get("ssid")
	if id == "" {
		return "", fmt.Errorf("project creation did not return a project ID")
	}
	return id, nil
}
