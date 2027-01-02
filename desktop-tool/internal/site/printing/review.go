package printing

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
	return nil
}
