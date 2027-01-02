package printing

import (
	"encoding/json"
	"fmt"
	"net/url"

	"mpc-autofill/internal/images"
	"mpc-autofill/internal/planning"
)

type imageInfo map[string]any

type projectFace struct {
	Layer, ImageInfo, CropInfo, UnpickInfo string
	ProductCode, ProductDesign, UserName   string
	DesignCount, TotalCount                int
	slots                                  [][]imageInfo
	images                                 map[string]imageInfo
	layout                                 imageInfo
}

func parseFaceData(data, layer string) (*projectFace, error) {
	var page struct{ Base projectFace }
	if err := json.Unmarshal([]byte(data), &page); err != nil {
		return nil, err
	}
	f := &page.Base
	if f.Layer != layer || f.DesignCount < 0 || f.DesignCount > planning.MaxProjectSize {
		return nil, fmt.Errorf("invalid %s editor parameters", layer)
	}
	var images []imageInfo
	if f.ImageInfo != "" {
		if err := json.Unmarshal([]byte(f.ImageInfo), &images); err != nil {
			return nil, err
		}
	}
	f.images = map[string]imageInfo{}
	for _, image := range images {
		if id, ok := image["ID"].(string); ok {
			f.images[id] = image
		}
	}
	if f.CropInfo != "" {
		if err := json.Unmarshal([]byte(f.CropInfo), &f.slots); err != nil {
			return nil, err
		}
	}
	f.slots = f.slots[:min(len(f.slots), f.DesignCount)]
	for len(f.slots) < f.DesignCount {
		f.slots = append(f.slots, []imageInfo{nil})
	}
	var layouts []imageInfo
	if f.UnpickInfo != "" {
		if err := json.Unmarshal([]byte(f.UnpickInfo), &layouts); err != nil {
			return nil, err
		}
		if len(layouts) > 0 {
			f.layout = layouts[0]
		}
	}
	return f, nil
}

func (f *projectFace) changedSlots(image images.Download) []int {
	var slots []int
	for _, i := range image.Slots {
		if i < len(f.slots) && (len(f.slots[i]) == 0 || f.slots[i][0]["SourceID"] != image.PID) {
			slots = append(slots, i)
		}
	}
	return slots
}

func (f *projectFace) form() url.Values {
	images := make([]imageInfo, 0, len(f.images))
	for _, im := range f.images {
		images = append(images, im)
	}
	list, _ := json.Marshal(images)
	slots, _ := json.Marshal(f.slots)
	return url.Values{
		f.Layer + "CropInfo": {string(slots)}, f.Layer + "ImageList": {string(list)},
		f.Layer + "DesignModePage": {"dn_playingcards_mode_n" + f.Layer[:1] + ".aspx"},
		"expand":                   {"null"}, "mapinfo": {"[]"},
	}
}
