package printing

import (
	"mpc-autofill/internal/browser"
	"mpc-autofill/internal/fulfillment"
	"mpc-autofill/internal/logging"
)

var requiredCookies = []string{"__pcunck", "ASP.NET_SessionId"}

const pageExpression = `({origin:location.origin,ssid:new URL(location.href).searchParams.get("ssid"),logout:Array.from(document.links).some(a=>a.href===location.origin+"/logout.aspx")})`

type pageState struct {
	Origin, SSID string
	Logout       bool
}

func (d *editor) authenticate(mode fulfillment.Mode) error {
	if d.browser == nil {
		b, err := browser.Launch(d.ctx, d.BrowserName, d.Binary)
		if err != nil {
			return err
		}
		d.browser = b
	}
	d.browser.Reviewing = false
	base := d.site.BaseURL
	signedIn := func(p pageState) bool { return p.Logout && p.Origin == base }
	var state pageState
	err := d.browser.Evaluate(d.ctx, pageExpression, &state)
	if err != nil {
		return err
	}
	if !signedIn(state) {
		logging.Info.Printf("Sign in to %s in the browser window to continue.", d.site.Name)
		d.progress.SetState("Defining Order", "Awaiting user sign-in")
		if err = d.browser.Navigate(d.ctx, base+"/login.aspx"); err != nil {
			return err
		}
		if err = d.waitForPage(&state, signedIn); err != nil {
			return err
		}
	}
	if mode != fulfillment.New {
		logging.Info.Println("Click 'Continue to edit' on your saved project to continue.")
		d.progress.SetState("Defining Order", "N/A")
		if err = d.browser.Navigate(d.ctx, base+"/design/dn_temporary_designes.aspx"); err != nil {
			return err
		}
		err = d.waitForPage(&state, func(p pageState) bool { return p.Origin == base && p.SSID != "" })
		if err != nil {
			return err
		}
		d.ssid = state.SSID
	}
	if err = d.importCookies(d.ctx); err != nil {
		return err
	}
	return d.browser.Navigate(d.ctx, "about:blank")
}

func (d *editor) waitForPage(state *pageState, ready func(pageState) bool) error {
	return d.browser.Wait(d.ctx, func() (bool, error) {
		var current pageState
		if err := d.browser.Evaluate(d.ctx, pageExpression, &current); err != nil {
			return false, err
		}
		*state = current
		return ready(current), nil
	})
}
