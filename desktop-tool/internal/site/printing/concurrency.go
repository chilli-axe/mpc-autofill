package printing

import (
	"errors"

	"mpc-autofill/internal/logging"
)

const maxUploads = 5

type uploadConcurrency struct {
	uploadLimit, successes int
}

func (c *uploadConcurrency) record(r uploadResult) {
	if errors.Is(r.err, statusError(520)) {
		c.uploadLimit = max(1, c.uploadLimit-1)
		c.successes = 0
		logging.Warning.Printf("HTTP 520 from uploader. Limiting concurrent uploads to %d.", c.uploadLimit)
	} else if r.uploaded {
		c.successes++
		if c.successes == 10 {
			c.uploadLimit = min(maxUploads, c.uploadLimit+1)
			c.successes = 0
		}
	}
}
