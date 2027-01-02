package printing

import (
	"mpc-autofill/internal/fulfillment"
	"mpc-autofill/internal/site"
)

func Sites() site.Registry {
	sites := site.Registry{register(MakePlayingCards)}
	for _, config := range PrinterStudio {
		sites = append(sites, register(config))
	}
	return sites
}

func register(config Config) site.Site {
	return site.Site{
		Name:               config.Name,
		CheckCompatibility: config.CheckCompatibility,
		NewDriver: func(options fulfillment.Options) fulfillment.SiteDriver {
			return NewDriver(config, options)
		},
	}
}
