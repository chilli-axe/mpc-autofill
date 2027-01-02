package printing

import (
	"errors"

	"mpc-autofill/internal/browser"
	"mpc-autofill/internal/fulfillment"
	"mpc-autofill/internal/logging"
)

var requiredCookies = []string{"__pcunck", "ASP.NET_SessionId"}

const savedProjectsPath = "/design/dn_temporary_designes.aspx"
const pageExpression = `({origin:location.origin,ssid:new URL(location.href).searchParams.get("ssid"),logout:Array.from(document.links).some(a=>a.href===location.origin+"/logout.aspx")})`

type pageState struct {
	Origin, SSID string
	Logout       bool
}

func (p pageState) signedIn(base string) bool {
	return p.Logout && p.Origin == base
}

func (d *editor) authenticate(mode fulfillment.Mode) error {
	if d.BrowserName == "safari" && d.site.Name != MakePlayingCards.Name {
		return errors.New("Safari account features are only available on MakePlayingCards")
	}
	if d.browser == nil {
		b, err := browser.Launch(d.ctx, d.BrowserName, d.Binary)
		if err != nil {
			return err
		}
		d.browser = b
	}
	d.browser.Reviewing = false
	if s, ok := d.browser.Session.(*browser.Safari); ok {
		if err := d.safariAccount(s, mode); err != nil {
			return err
		}
		// WebDriver can only update cookies for the current page's origin.
		return d.importCookies(d.ctx)
	}
	base := d.site.BaseURL
	var state pageState
	err := d.browser.Evaluate(d.ctx, pageExpression, &state)
	if err != nil {
		return err
	}
	if !state.signedIn(base) {
		logging.Info.Printf("Sign in to %s in the browser window to continue.", d.site.Name)
		d.progress.SetState("Defining Order", "Awaiting user sign-in")
		if err = d.browser.Navigate(d.ctx, base+"/login.aspx"); err != nil {
			return err
		}
		if err = d.waitForPage(&state, func(p pageState) bool { return p.signedIn(base) }); err != nil {
			return err
		}
	}
	if mode != fulfillment.New {
		logging.Info.Println("Click 'Continue to edit' on your saved project to continue.")
		d.progress.SetState("Defining Order", "N/A")
		if err = d.browser.Navigate(d.ctx, base+savedProjectsPath); err != nil {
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
