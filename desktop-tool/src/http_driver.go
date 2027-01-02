package src

import (
	"context"
	"encoding/json"
	"encoding/xml"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"time"
)

const frontRoute = "/products/playingcard/design/dn_playingcards_front_dynamic.aspx"

var savedProjectID = regexp.MustCompile(`^[0-9a-fA-F]{32}$`)

type Method string

const (
	NewProject      Method = "new"
	AppendProject   Method = "append"
	ContinueProject Method = "continue"
)

type ProjectResult struct {
	Name          string `json:"name"`
	Mode          Method `json:"mode"`
	Quantity      int    `json:"quantity"`
	Stock         string `json:"stock"`
	Foil          bool   `json:"foil"`
	ReviewURL     string `json:"review_url"`
	SkippedImages int    `json:"skipped_images"`
}

type HTTPDriver struct {
	Report                 func(ProjectResult)
	Progress               *Progress
	site                   TargetSite
	ctx                    context.Context
	client                 *http.Client
	browser                *browser
	openReview             func(string) error
	Binary, BrowserName    string
	CDN                    ImageCDN
	SaveThreshold          int
	SkipReview             bool
	ssid, projectName      string
	face                   *projectFace
	uploadLimit, successes int
	skipped                int
}

func NewDriver(ctx context.Context, site TargetSite) *HTTPDriver {
	progress := NewProgress(0, 1)
	return &HTTPDriver{
		ctx:         ctx,
		site:        site,
		client:      &http.Client{Timeout: 120 * time.Second, Jar: newJar()},
		Progress:    progress,
		Report:      progress.printResult,
		openReview:  openURL,
		uploadLimit: threads,
	}
}

func (d *HTTPDriver) Close() {
	d.Progress.stop()
	if d.browser != nil {
		d.browser.close()
	}
	d.client.CloseIdleConnections()
}

func (d *HTTPDriver) url(route string) string {
	return d.site.BaseURL + "/" + route + "?ssid=" + url.QueryEscape(d.ssid)
}

func (d *HTTPDriver) createProject(o CardOrder) (string, error) {
	p, err := d.getPage(d.site.BaseURL + "/" + d.site.StartingRoute)
	if err != nil {
		return "", err
	}
	pcs, err := p.bracket("dro_choosesize", o.Quantity)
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
	if d.site.Name == "MakePlayingCards" {
		params.Set("packid", "PB_043")
		params.Set("processno", "PPR_0009")
	}
	if o.Foil {
		if d.site.SupportsFoil {
			params.Set("producteffectno", "EF_055")
		} else {
			warning.Printf("%s does not support foil. Creating a non-foil project.", d.site.Name)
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

func (d *HTTPDriver) loadFace(layer string) (*projectFace, error) {
	p, err := d.getPage(d.url("products/playingcard/design/dn_playingcards_" + layer + "_dynamic.aspx"))
	if err != nil {
		return nil, err
	}
	if p.fields["hdParameter"] == "" {
		return nil, fmt.Errorf("could not load %s editor on %s", layer, d.site.Name)
	}
	return parseFaceData(p.fields["hdParameter"], layer)
}

func (d *HTTPDriver) configureFace(layer string, quantity int, same bool) error {
	endpoint := d.url("products/playingcard/design/dn_playingcards_mode_n" + layer[:1] + ".aspx")
	p, err := d.getPage(endpoint)
	if err != nil {
		return err
	}
	count := quantity
	if same {
		count = 1
	}
	form := p.hidden
	form.Set("__EVENTTARGET", "btn_next_step")
	form.Set("hidd_mode", "ImageText")
	form.Set("hidd_totalcount", strconv.Itoa(quantity))
	form.Set("hidd_design_count", strconv.Itoa(count))
	if layer == "front" {
		var pack struct{ AttachNo, PackingNo any }
		if err = json.Unmarshal([]byte(form.Get("hidd_packing_condition_info")), &pack); err != nil {
			return fmt.Errorf("invalid packing options: %w", err)
		}
		pcs, err := p.bracket("dro_total_count", quantity)
		if err != nil {
			return err
		}
		form.Set("txt_card_number", strconv.Itoa(quantity))
		form.Set("dro_total_count", pcs)
		form.Set("hidd_material_no", fmt.Sprint(pack.AttachNo))
		form.Set("hidd_packing_no", fmt.Sprint(pack.PackingNo))
	}
	if _, err = d.post(endpoint, form, ""); err != nil {
		return err
	}
	d.face, err = d.loadFace(layer)
	if err != nil {
		return err
	}
	if d.face.DesignCount != count {
		return fmt.Errorf("expected %d %s designs, received %d", count, layer, d.face.DesignCount)
	}
	return nil
}

func (d *HTTPDriver) postDesign(action string, form url.Values) (string, error) {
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

func (d *HTTPDriver) persist(save bool) error {
	if _, err := d.postDesign("keep_transition_data", d.face.form()); err != nil {
		return err
	}
	if !save {
		return nil
	}
	_, err := d.postDesign("project_save", url.Values{"name": {d.projectName}})
	return err
}

func (d *HTTPDriver) pageToBacks(o CardOrder) error {
	if err := d.persist(false); err != nil {
		return err
	}
	back, err := d.loadFace("back")
	if err != nil {
		return err
	}
	single := len(back.slots) <= 1 && o.Backs[0].ID != ""
	for _, card := range o.Backs {
		if card.ID != o.Backs[0].ID {
			single = false
			break
		}
	}
	if err = d.configureFace("back", o.Quantity, single); err != nil {
		return err
	}
	if !single && len(back.slots) == 1 {
		for i := range d.face.slots {
			d.face.slots[i] = back.slots[0]
		}
		for id, image := range back.images {
			d.face.images[id] = image
		}
	}
	return nil
}

func (d *HTTPDriver) ExecuteOrder(order CardOrder, method Method) error {
	start := time.Now()
	d.skipped = 0
	p := d.Progress
	p.start(order)

	name := []rune(order.Name)
	if len(name) > 21 {
		name = append(name[:18], '.', '.', '.')
	}
	d.projectName = string(name) + start.Format(" 2006-01-02")
	var err error
	authenticated := method != NewProject || d.SaveThreshold > 0
	if authenticated {
		if err = d.authenticate(method); err != nil {
			return err
		}
	} else {
		d.client.Jar = newJar()
	}
	Info.Printf("Auto-filling %s", order.Name)
	Info.Println("  " + order.Overview())
	p.setState("Defining Order", "N/A")
	if method == NewProject {
		d.ssid, err = d.createProject(order)
		if err != nil {
			return err
		}
	} else if method == AppendProject {
		front, err := d.loadFace("front")
		if err != nil {
			return err
		}
		order, err = order.AppendTo(front.TotalCount)
		p.totalImages = imageCount(order.Fronts) + imageCount(order.Backs)
		if err != nil {
			return err
		}
	}
	ctx, cancel := context.WithCancel(d.ctx)
	defer cancel()
	fronts := d.CDN.downloadImages(ctx, order.Fronts)
	if err = d.configureFace("front", order.Quantity, false); err != nil {
		return err
	}
	p.setState("Inserting Fronts", "N/A")
	if err = d.processImages(fronts); err != nil {
		return err
	}
	p.setState("Paging to Backs", "N/A")
	backs := d.CDN.downloadImages(ctx, order.Backs)
	if err = d.pageToBacks(order); err != nil {
		return err
	}
	p.setState("Inserting Backs", "N/A")
	if err = d.processImages(backs); err != nil {
		return err
	}
	p.setState("Paging to Review", "N/A")
	if err = d.persist(false); err != nil {
		return err
	}
	review := d.url("design/dn_preview_layout.aspx")
	d.Report(ProjectResult{
		Name: order.Name, Mode: method, Quantity: order.Quantity, Stock: order.Stock, Foil: order.Foil,
		ReviewURL: review, SkippedImages: d.skipped,
	})
	if err = d.review(review, authenticated); err != nil {
		return err
	}
	p.finish()
	Info.Println(elapsedTime(time.Since(start)))
	return nil
}

func (d *HTTPDriver) review(link string, authenticated bool) error {
	if d.SkipReview {
		return nil
	}
	if !authenticated {
		return d.openReview(link)
	}
	if err := d.syncBrowser(); err != nil {
		return err
	}
	if err := d.browser.navigate(d.ctx, link); err != nil {
		return err
	}
	d.browser.reviewing = true
	return nil
}
