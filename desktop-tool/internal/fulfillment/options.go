package fulfillment

import "mpc-autofill/internal/images"

type ProjectChoice struct {
	Label string
	Page  bool
}

type AccountPrompts interface {
	Credentials() (email, password string, err error)
	ChooseProject([]ProjectChoice) (int, error)
}

type Options struct {
	Account             AccountPrompts
	BrowserName, Binary string
	Download            func(images.Batch) <-chan images.Download
	SaveThreshold       int
	SkipReview          bool
}
