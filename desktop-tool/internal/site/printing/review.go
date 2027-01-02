package printing

import "mpc-autofill/internal/logging"

func (d *editor) review(link string, authenticated bool) error {
	if d.SkipReview {
		return nil
	}
	if !authenticated {
		return d.openReview(link)
	}
	if err := d.syncBrowser(d.ctx); err != nil {
		return err
	}
	if err := d.browser.Navigate(d.ctx, link); err != nil {
		return err
	}
	d.browser.Reviewing = true
	if d.BrowserName == "safari" {
		logging.Info.Println("Click the Safari window and choose Stop Session to take control. Review and save your project before exiting.")
	}
	return nil
}
