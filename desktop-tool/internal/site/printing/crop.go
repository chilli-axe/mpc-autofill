package printing

import (
	"encoding/json"
	"fmt"
	"net/url"
	"strconv"
)

func (d *editor) analyse(source imageInfo, slot int) (imageInfo, error) {
	f := d.face
	if f.layout == nil {
		return nil, fmt.Errorf("missing %s layout", f.Layer)
	}
	data, _ := json.Marshal(source)
	form := url.Values{
		"photoindex": {strconv.Itoa(slot)}, "scale": {"1"}, "source": {string(data)}, "filter": {""},
		"productCode": {f.ProductCode}, "designCode": {f.ProductDesign}, "face": {f.Layer}, "sortNo": {"0"}, "pix": {"0"},
	}
	for key, field := range map[string]string{"width": "Width", "height": "Height", "dpi": "Resolution", "auto": "AutoDirection", "applyMask": "ApplyMask"} {
		form.Set(key, fmt.Sprint(f.layout[field]))
	}
	value, err := d.postDesign("product_analysis_photo", form)
	if err != nil {
		return nil, err
	}
	var result struct{ CropInfo imageInfo }
	if err = json.Unmarshal([]byte(value), &result); err != nil {
		return nil, err
	}
	if result.CropInfo["SourceID"] != source["ID"] {
		return nil, fmt.Errorf("unexpected crop for image %v", source["ID"])
	}
	return result.CropInfo, nil
}
