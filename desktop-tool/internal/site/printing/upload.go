package printing

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"mime"
	"mime/multipart"
	"net/http"
	"net/textproto"
	"net/url"
	"os"
	"path/filepath"
	"time"

	"mpc-autofill/internal/images"
)

const frontRoute = "/products/playingcard/design/dn_playingcards_front_dynamic.aspx"

func (d *editor) upload(image images.Download) (imageInfo, error) {
	var source imageInfo
	if d.site.ReuseURL != "" {
		data, err := d.post(d.site.ReuseURL, url.Values{"co": {image.PID}}, d.site.BaseURL+"/")
		if err != nil {
			return nil, err
		}
		data = bytes.TrimSpace(data)
		if len(data) > 0 && data[0] == '{' {
			err = json.Unmarshal(data, &source)
			return source, err
		}
	}
	body, contentType, err := d.uploadBody(image.Path)
	if err != nil {
		return nil, err
	}
	data, _, err := d.request("POST", d.site.BaseURL+"/uploader/up_product.aspx", body, http.Header{
		"Content-Type": {contentType}, "Referer": {d.site.BaseURL + frontRoute}, "Origin": {d.site.BaseURL},
	})
	if err != nil {
		return nil, err
	}
	p, err := parsePage(data)
	if err != nil {
		return nil, err
	}
	if err = json.Unmarshal([]byte(p.fields["hidd_image_info"]), &source); err != nil {
		return nil, fmt.Errorf("invalid uploader response: %w", err)
	}
	return source, nil
}

func (d *editor) uploadBody(path string) (io.Reader, string, error) {
	file, err := os.Open(path)
	if err != nil {
		return nil, "", err
	}
	defer file.Close()
	body := new(bytes.Buffer)
	writer := multipart.NewWriter(body)
	kind := mime.TypeByExtension(filepath.Ext(path))
	if kind == "" {
		kind = "application/octet-stream"
	}
	disposition := mime.FormatMediaType("form-data", map[string]string{"name": "fileData", "filename": filepath.Base(path)})
	part, err := writer.CreatePart(textproto.MIMEHeader{"Content-Type": {kind}, "Content-Disposition": {disposition}})
	if err != nil {
		return nil, "", err
	}
	if _, err = io.Copy(part, file); err != nil {
		return nil, "", err
	}
	for key, value := range map[string]string{
		"un": d.face.UserName, "layer": d.face.Layer, "st": time.Now().Format("2006/01/02 15:04:05.000"), "pt": "0", "ip": "",
	} {
		if err = writer.WriteField(key, value); err != nil {
			return nil, "", err
		}
	}
	return body, writer.FormDataContentType(), writer.Close()
}
