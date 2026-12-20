package src

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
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
)

func (d *HTTPDriver) upload(image downloadedImage) (imageInfo, error) {
	var source imageInfo
	if d.site.Name == "MakePlayingCards" {
		data, err := d.post("https://cd2.makeplayingcards.com/uploader/ck_product.ashx", url.Values{"co": {image.PID}}, d.site.BaseURL+"/")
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

func (d *HTTPDriver) uploadBody(path string) (io.Reader, string, error) {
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

type uploadJob struct {
	image    downloadedImage
	attempts int
}

type uploadResult struct {
	pid          string
	source, crop imageInfo
	uploaded     bool
	err          error
}

func (d *HTTPDriver) prepareImage(image downloadedImage, source imageInfo) uploadResult {
	r := uploadResult{pid: image.PID, source: source}
	if source == nil {
		r.source, r.err = d.upload(image)
		if r.err != nil {
			return r
		}
		if r.source["ID"] != image.PID {
			r.err = fmt.Errorf("uploaded image hash differs from local file")
			return r
		}
		r.uploaded = true
	}
	r.crop, r.err = d.analyse(r.source, image.Slots[0])
	return r
}

func (d *HTTPDriver) processImages(downloads <-chan downloadedImage) error {
	info.Printf("Inserting %s images", d.face.Layer)
	worker := *d
	ctx, cancel := context.WithCancel(d.ctx)
	worker.ctx = ctx
	jobs := map[string]*uploadJob{}
	var queue []*uploadJob
	results := make(chan uploadResult, threads)
	active, changes, processed := 0, 0, 0
	defer func() {
		cancel()
		for active > 0 {
			<-results
			active--
		}
	}()
	for downloads != nil || active > 0 || len(queue) > 0 {
		for active < d.uploadLimit && len(queue) > 0 {
			job := queue[0]
			queue = queue[1:]
			job.attempts++
			active++
			go func(image downloadedImage, source imageInfo) { results <- worker.prepareImage(image, source) }(job.image, d.face.images[job.image.PID])
		}
		select {
		case <-d.ctx.Done():
			return d.ctx.Err()
		case image, ok := <-downloads:
			if !ok {
				downloads = nil
				continue
			}
			if image.Err != nil {
				d.skipped++
				warning.Printf("Skipping %v", image.Err)
				continue
			}
			debug.Printf("Ready for upload: %s", image.Path)
			image.Slots = d.face.changedSlots(image)
			if len(image.Slots) == 0 {
				continue
			}
			if other := jobs[image.PID]; other != nil {
				other.image.Slots = append(other.image.Slots, image.Slots...)
				continue
			}
			job := &uploadJob{image: image}
			jobs[image.PID] = job
			queue = append(queue, job)
		case r := <-results:
			active--
			job := jobs[r.pid]
			if errors.Is(r.err, statusError(520)) {
				d.uploadLimit = max(1, d.uploadLimit-1)
				d.successes = 0
				warning.Printf("HTTP 520. Limiting concurrent uploads to %d", d.uploadLimit)
			} else if r.uploaded {
				d.successes++
				if d.successes == 10 {
					d.uploadLimit = min(threads, d.uploadLimit+1)
					d.successes = 0
				}
			}
			if r.err != nil && job.attempts < 3 {
				warning.Printf("Retrying %s: %v", job.image.Path, r.err)
				queue = append(queue, job)
				continue
			}
			delete(jobs, r.pid)
			if r.err != nil {
				d.skipped++
				warning.Printf("Skipping %s at slots %v after three attempts: %v", job.image.Path, job.image.Slots, r.err)
				continue
			}
			d.face.images[r.pid] = r.source
			for _, i := range job.image.Slots {
				d.face.slots[i] = []imageInfo{r.crop}
			}
			processed += len(job.image.Slots)
			info.Printf("%s: updated %d slots (%s)", d.face.Layer, processed, filepath.Base(job.image.Path))
			changes++
			if changes == d.SaveThreshold {
				if err := d.persist(true); err != nil {
					return err
				}
				changes = 0
			}
		}
	}
	if changes > 0 && d.SaveThreshold > 0 {
		return d.persist(true)
	}
	return nil
}
