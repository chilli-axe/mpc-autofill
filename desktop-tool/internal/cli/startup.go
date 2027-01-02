package cli

import (
	"sort"

	"github.com/charmbracelet/huh"
	"mpc-autofill/internal/browser"
	"mpc-autofill/internal/collection"
	"mpc-autofill/internal/site"
)

func (p prompt) Configure(o *collection.Inputs, missing collection.Missing) error {
	groups := startupQuestions(o, missing, p.sites)
	if len(groups) == 0 {
		return nil
	}
	return huh.NewForm(groups...).RunWithContext(p.ctx)
}

func startupQuestions(o *collection.Inputs, missing collection.Missing, registry site.Registry) []*huh.Group {
	const hint = "\n(Press Enter if you're not sure.)"
	var groups []*huh.Group
	add := func(field huh.Field) {
		groups = append(groups, huh.NewGroup(field))
	}
	if missing.Browser {
		o.Browser = browser.DefaultBrowser()
		add(huh.NewSelect[string]().
			Title("Which web browser should the tool use for sign-in?" + hint).
			Options(huh.NewOptions(browser.Browsers...)...).
			Value(&o.Browser))
	}
	if missing.Site {
		var sites []string
		for _, site := range registry {
			sites = append(sites, site.Name)
		}
		sort.Strings(sites)
		add(huh.NewSelect[string]().
			Title("Which site should the tool auto-fill your project into?" + hint).
			Options(huh.NewOptions(sites...)...).
			Value(&o.Site))
	}
	if missing.Save {
		add(huh.NewConfirm().
			Title("Automatically save this project to your account while the tool is running?" + hint).
			Value(&o.Save))
	}
	if missing.Process {
		add(huh.NewConfirm().
			Title("Download optimised images from the MPC Autofill CDN to reduce upload times?\nThe defaults are 800 DPI and JPEG quality 95." + hint).
			Value(&o.Process))
	}
	return groups
}
