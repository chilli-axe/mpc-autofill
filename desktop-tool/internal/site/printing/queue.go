package printing

import (
	"context"
	"fmt"

	"mpc-autofill/internal/images"
	"mpc-autofill/internal/logging"
)

type uploadJob struct {
	image    images.Download
	attempts int
}

type uploadResult struct {
	pid          string
	source, crop imageInfo
	uploaded     bool
	err          error
}

func (d *editor) prepareImage(image images.Download, source imageInfo) uploadResult {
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

func (d *editor) processImages(downloads <-chan images.Download) error {
	p := d.progress
	worker := *d
	ctx, cancel := context.WithCancel(d.ctx)
	worker.ctx = ctx
	jobs := map[string]*uploadJob{}
	var queue []*uploadJob
	results := make(chan uploadResult, maxUploads)
	active, changes := 0, 0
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
			p.SetActivity(fmt.Sprintf("Uploading %q", job.image.Name))
			go func(image images.Download, source imageInfo) { results <- worker.prepareImage(image, source) }(job.image, d.face.images[job.image.PID])
		}
		select {
		case <-d.ctx.Done():
			return d.ctx.Err()
		case image, ok := <-downloads:
			if !ok {
				downloads = nil
				continue
			}
			p.Downloaded()
			if image.Err != nil {
				d.skipped++
				logging.Warning.Printf("%v", image.Err)
				p.CompleteImage()
				continue
			}
			logging.Debug.Printf("Ready for upload: %s", image.Path)
			image.Slots = d.face.changedSlots(image)
			if len(image.Slots) == 0 {
				p.CompleteImage()
				continue
			}
			if other := jobs[image.PID]; other != nil {
				p.CompleteImage()
				other.image.Slots = append(other.image.Slots, image.Slots...)
				continue
			}
			job := &uploadJob{image: image}
			jobs[image.PID] = job
			queue = append(queue, job)
		case r := <-results:
			active--
			job := jobs[r.pid]
			d.uploadConcurrency.record(r)
			if r.err != nil && job.attempts < 3 {
				logging.Warning.Printf("Retrying %s: %v", job.image.Name, r.err)
				queue = append(queue, job)
				continue
			}
			delete(jobs, r.pid)
			p.CompleteImage()
			if r.err != nil {
				d.skipped++
				logging.Warning.Printf("Skipping %s after three attempts: %v", job.image.Name, r.err)
				continue
			}
			d.face.images[r.pid] = r.source
			for _, i := range job.image.Slots {
				d.face.slots[i] = []imageInfo{r.crop}
			}

			changes++
			if changes == d.SaveThreshold {
				if err := d.saveToAccount(); err != nil {
					return err
				}
				changes = 0
			}
		}
	}
	if changes > 0 && d.SaveThreshold > 0 {
		return d.saveToAccount()
	}
	return nil
}
