package collection

import (
	"errors"

	"mpc-autofill/internal/fulfillment"
	"mpc-autofill/internal/planning"
	"mpc-autofill/internal/site"
)

type Prompts interface {
	fulfillment.AccountPrompts
	Configure(*Inputs, Missing) error
	SelectOrders([]string) ([]string, error)
	ChooseSplits(planning.Group) ([]int, error)
	ChooseMode() (fulfillment.Mode, error)
	Pause(bool) error
	Finish() error
}

type Missing struct {
	Browser, Site, Save, Process bool
}

type Collector struct {
	Inputs
	Missing Missing
	Prompts Prompts
}

func (c *Collector) Collect(files []string, sites site.Registry) (site.Site, []string, error) {
	if c.Interactive {
		if err := c.Prompts.Configure(&c.Inputs, c.Missing); err != nil {
			return site.Site{}, nil, err
		}
	}
	if err := c.validate(files); err != nil {
		return site.Site{}, nil, err
	}
	target, err := sites.Lookup(c.Site)
	if err != nil {
		return site.Site{}, nil, err
	}
	paths, err := Discover(c.Directory, files)
	if err != nil {
		return site.Site{}, nil, err
	}
	if len(paths) == 0 {
		return site.Site{}, nil, errors.New("no XML files found")
	}
	if c.Directory == "" && len(files) == 0 && len(paths) > 1 {
		paths, err = c.Prompts.SelectOrders(paths)
	}
	return target, paths, err
}

func (c Collector) ResolveMode() (fulfillment.Mode, error) {
	if c.Mode != "" {
		return c.Mode, nil
	}
	if c.Interactive {
		return c.Prompts.ChooseMode()
	}
	return fulfillment.New, nil
}

func (c Collector) SplitChoice() planning.ChooseSplits {
	if c.Interactive {
		return c.Prompts.ChooseSplits
	}
	return nil
}
