package collection

import (
	"os"
	"path/filepath"

	"mpc-autofill/internal/fulfillment"
	"mpc-autofill/internal/images"
	"mpc-autofill/internal/planning"
)

type Inputs struct {
	Directory, Browser, Binary, Site, Level   string
	Save, AllowSleep, Process, Combine, Debug bool
	Threshold, DPI, Quality                   int
	Interactive                               bool
	Mode                                      fulfillment.Mode
	SplitSize                                 int
	Splits                                    []int
}

func (o Inputs) StorageDirectory() string {
	if o.Directory != "" {
		return o.Directory
	}
	path, err := os.Executable()
	if err != nil {
		return "."
	}
	return filepath.Dir(path)
}

func (o Inputs) Planning() planning.Options {
	return planning.Options{Combine: o.Combine, SplitSize: o.SplitSize, Splits: o.Splits}
}

func (o Inputs) ImageResolver(storage string) images.Resolver {
	resolver := images.Resolver{Directory: storage}
	if o.Process {
		resolver.DPI = o.DPI
		resolver.Quality = o.Quality
	}
	return resolver
}

func (o Inputs) Fulfillment() fulfillment.Options {
	opts := fulfillment.Options{BrowserName: o.Browser, Binary: o.Binary, SkipReview: !o.Interactive}
	if o.Save {
		opts.SaveThreshold = o.Threshold
	}
	return opts
}
