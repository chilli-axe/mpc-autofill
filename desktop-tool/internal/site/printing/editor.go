package printing

import (
	"context"
	"fmt"
	"net/url"
	"time"

	"mpc-autofill/internal/fulfillment"
	"mpc-autofill/internal/images"
	"mpc-autofill/internal/order"
	"mpc-autofill/internal/planning"
	"mpc-autofill/internal/project"
)

type editor struct {
	*Driver
	ctx               context.Context
	progress          fulfillment.Progress
	ssid, projectName string
	face              *projectFace
	skipped           int
}

func (d *editor) url(route string) string {
	return d.site.BaseURL + "/" + route + "?ssid=" + url.QueryEscape(d.ssid)
}

func (d *editor) fulfill(plan planning.PlannedProject, mode fulfillment.Mode) (*fulfillment.Result, error) {
	name := []rune(plan.Name)
	if len(name) > 21 {
		name = append(name[:18], '.', '.', '.')
	}
	d.projectName = string(name) + time.Now().Format(" 2006-01-02")
	authenticated := mode != fulfillment.New || d.SaveThreshold > 0
	if authenticated {
		if err := d.authenticate(mode); err != nil {
			return nil, err
		}
	} else {
		d.client.Jar = newJar()
	}
	d.progress.SetState("Defining Order", "N/A")
	cards := plan.Cards
	switch mode {
	case fulfillment.New:
		id, err := d.createProject(plan)
		if err != nil {
			return nil, err
		}
		d.ssid = id
	case fulfillment.Append:
		front, err := d.loadFace("front")
		if err != nil {
			return nil, err
		}
		cards, err = appendCards(cards, front.TotalCount)
		if err != nil {
			return nil, err
		}
	case fulfillment.Continue:
		// The editor reuses existing images and only writes changed slots.
	default:
		return nil, fmt.Errorf("unknown mode %q", mode)
	}
	if err := d.populate(cards); err != nil {
		return nil, err
	}
	review := d.url("design/dn_preview_layout.aspx")
	result := &fulfillment.Result{
		Project:       project.Project{Name: plan.Name, Site: d.site.Name, Quantity: len(cards), Printing: plan.Printing, ReviewURL: review},
		Mode:          mode,
		SkippedImages: d.skipped,
	}
	return result, d.review(review, authenticated)
}

func (d *editor) populate(cards []order.Card) error {
	fronts, backs := make([]order.Image, len(cards)), make([]order.Image, len(cards))
	for i, card := range cards {
		fronts[i], backs[i] = card.Front, card.Back
	}
	p := d.progress
	frontImages, backImages := images.Group(fronts), images.Group(backs)
	p.SetImageTotal(len(frontImages) + len(backImages))
	downloads := d.Download(frontImages)
	if err := d.configureFace("front", len(cards), false); err != nil {
		return err
	}
	p.SetState("Inserting Fronts", "N/A")
	if err := d.processImages(downloads); err != nil {
		return err
	}
	p.SetState("Paging to Backs", "N/A")
	downloads = d.Download(backImages)
	if err := d.pageToBacks(backs); err != nil {
		return err
	}
	p.SetState("Inserting Backs", "N/A")
	if err := d.processImages(downloads); err != nil {
		return err
	}
	p.SetState("Paging to Review", "N/A")
	return d.persistDesign()
}
