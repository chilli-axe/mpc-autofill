package fulfillment

import "mpc-autofill/internal/images"

type Options struct {
	BrowserName, Binary string
	Download            func(images.Batch) <-chan images.Download
	SaveThreshold       int
	SkipReview          bool
}
