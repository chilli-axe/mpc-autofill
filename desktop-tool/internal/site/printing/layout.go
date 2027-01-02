package printing

import (
	"encoding/json"
	"fmt"
	"strconv"

	"mpc-autofill/internal/order"
)

func (d *editor) loadFace(layer string) (*projectFace, error) {
	p, err := d.getPage(d.url("products/playingcard/design/dn_playingcards_" + layer + "_dynamic.aspx"))
	if err != nil {
		return nil, err
	}
	if p.fields["hdParameter"] == "" {
		return nil, fmt.Errorf("could not load %s editor on %s", layer, d.site.Name)
	}
	return parseFaceData(p.fields["hdParameter"], layer)
}

func (d *editor) configureFace(layer string, quantity int, same bool) error {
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

func (d *editor) pageToBacks(backs []order.Image) error {
	if err := d.persistDesign(); err != nil {
		return err
	}
	back, err := d.loadFace("back")
	if err != nil {
		return err
	}
	single := len(back.slots) <= 1 && backs[0].ID != ""
	for _, card := range backs {
		if card.Reference() != backs[0].Reference() {
			single = false
			break
		}
	}
	if err = d.configureFace("back", len(backs), single); err != nil {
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
