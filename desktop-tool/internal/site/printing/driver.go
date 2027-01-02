package printing

import (
	"context"

	"mpc-autofill/internal/browser"
	"mpc-autofill/internal/fulfillment"
)

type Driver struct {
	fulfillment.Options
	session
	openReview func(string) error
	uploadConcurrency
}

func NewDriver(site Config, options fulfillment.Options) *Driver {
	openReview := browser.OpenURL
	if options.BrowserName == "safari" {
		openReview = browser.OpenSafari
	}
	return &Driver{
		Options:           options,
		session:           newSession(site),
		openReview:        openReview,
		uploadConcurrency: uploadConcurrency{uploadLimit: maxUploads},
	}
}

func (d *Driver) Fulfill(ctx context.Context, r fulfillment.Request, p fulfillment.Progress) (*fulfillment.Result, error) {
	e := editor{Driver: d, ctx: ctx, progress: p}
	return e.fulfill(r.Project, r.Mode)
}
