package images

import (
	"fmt"
	"path/filepath"

	"mpc-autofill/internal/order"
)

type Download struct {
	Name      string
	Path, PID string
	Slots     []int
	Err       error
}

type request struct {
	image order.Image
	slots []int
}

type Batch []request

func Group(cards []order.Image) Batch {
	var batch Batch
	indices := make(map[order.ImageReference]int)
	for slot, card := range cards {
		if card.ID == "" {
			continue
		}
		key := card.Reference()
		i, ok := indices[key]
		if !ok {
			i = len(batch)
			indices[key] = i
			batch = append(batch, request{image: card})
		}
		batch[i].slots = append(batch[i].slots, slot)
	}
	return batch
}

func (r request) result(file resolvedImage) Download {
	name := r.image.Name
	if name == "" {
		name = filepath.Base(r.image.ID)
	}
	result := Download{Name: name, Slots: r.slots, Path: file.path, PID: file.pid}
	if file.err != nil {
		result.Err = fmt.Errorf("Failed to download '%s' - allocated to slot/s %v.\n%w", name, r.slots, file.err)
	}
	return result
}
