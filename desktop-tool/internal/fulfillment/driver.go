package fulfillment

import "context"

type SiteDriver interface {
	// A project that reached review is returned even if opening it failed.
	Fulfill(context.Context, Request, Progress) (*Result, error)
	Close()
}
