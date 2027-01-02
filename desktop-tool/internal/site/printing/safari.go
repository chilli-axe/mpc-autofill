package printing

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"time"

	"mpc-autofill/internal/browser"
	"mpc-autofill/internal/fulfillment"
	"mpc-autofill/internal/logging"
)

// Safari blocks manual interaction until the user ends the WebDriver session.
func (d *editor) safariAccount(s *browser.Safari, mode fulfillment.Mode) error {
	logging.Info.Println("Leave Safari untouched until review. Answer prompts in the terminal.")
	if err := d.safariLogin(s); err != nil {
		return err
	}
	if mode == fulfillment.New {
		return nil
	}
	return d.safariProject(s)
}

const loginForm = `
const email = document.getElementById("txt_email");
const password = document.getElementById("txt_password");
const submit = document.querySelector(".bn_login a");
if (location.href !== arguments[0] || !email?.form || email.form.action !== location.href ||
	password?.type !== "password" || password.form !== email.form || !submit) return false;
if (arguments.length > 1) {
	email.value = arguments[1];
	password.value = arguments[2];
	submit.click();
}
return true;`

func (d *editor) safariLogin(s *browser.Safari) error {
	base := d.site.BaseURL
	signedIn := func(ctx context.Context) (bool, error) {
		var page pageState
		err := s.Evaluate(ctx, pageExpression, &page)
		return page.signedIn(base), err
	}
	if ok, err := signedIn(d.ctx); ok || err != nil {
		return err
	}
	login := base + "/login.aspx"
	if err := s.Navigate(d.ctx, login); err != nil {
		return err
	}
	if ok, err := signedIn(d.ctx); ok || err != nil {
		return err
	}
	var valid bool
	if err := s.Execute(d.ctx, loginForm, []any{login}, &valid); err != nil || !valid {
		return errors.New("could not verify the MakePlayingCards login form")
	}
	email, password, err := d.Account.Credentials()
	if err != nil {
		return err
	}
	err = s.Execute(d.ctx, loginForm, []any{login, email, password}, &valid)
	if !errors.Is(err, browser.ErrNavigation) && (err != nil || !valid) {
		return errors.New("could not submit the MakePlayingCards login form")
	}
	return d.waitForSafari("MakePlayingCards did not confirm sign-in. Check your credentials or any required verification", signedIn)
}

func (d *editor) waitForSafari(timeout string, ready func(context.Context) (bool, error)) error {
	ctx, cancel := context.WithTimeout(d.ctx, 30*time.Second)
	defer cancel()
	err := d.browser.Wait(ctx, func() (bool, error) { return ready(ctx) })
	if errors.Is(err, context.DeadlineExceeded) {
		return errors.New(timeout)
	}
	return err
}

const savedProjectList = `
	const page = ` + pageExpression + `;
	if (!page.logout || page.origin + location.pathname !== arguments[0]) return null;
	const box = document.querySelector("#divTemporaryBox");
	if (!box) return null;
	if (box.querySelector(".notitem")) return [];
	const rows = [...box.querySelectorAll(".bmbox")];
	if (!rows.length) return null;
	const choices = [];
	for (const row of rows) {
		const link = row.querySelector(".bn_project_continue a");
		const name = row.querySelector(".bmname")?.innerText.trim();
		if (!link || !name) continue;
		const label = [name, row.querySelector(".productremark")?.innerText,
			row.querySelector(".bmdate")?.innerText].filter(Boolean).join(" — ");
		choices.push({name, label, link});
	}
	for (const link of document.querySelectorAll("#Pager1 a:not([disabled])")) {
		const label = link.innerText.trim();
		if (/^(next|previous)$/i.test(label)) choices.push({label, link});
	}
	return choices;`

type projectLink struct {
	Name, Label string
	Link        json.RawMessage
}

func (d *editor) safariProject(s *browser.Safari) error {
	url := d.site.BaseURL + savedProjectsPath
	if err := s.Navigate(d.ctx, url); err != nil {
		return err
	}
	var previous json.RawMessage
	for {
		choices, err := d.savedProjects(s, url, previous)
		if err != nil {
			return err
		}
		items := make([]fulfillment.ProjectChoice, len(choices))
		for i, c := range choices {
			items[i] = fulfillment.ProjectChoice{Label: strings.Join(strings.Fields(c.Label), " "), Page: c.Name == ""}
		}
		index, err := d.Account.ChooseProject(items)
		if err != nil {
			return err
		}
		choice := choices[index]
		err = s.Execute(d.ctx, "arguments[0].click()", []any{choice.Link}, nil)
		if err != nil && !errors.Is(err, browser.ErrNavigation) {
			return err
		}
		if choice.Name != "" {
			return d.waitForEditor(s, choice.Name)
		}
		previous = choices[0].Link
	}
}

func (d *editor) savedProjects(s *browser.Safari, url string, previous json.RawMessage) ([]projectLink, error) {
	var links []projectLink
	err := d.waitForSafari("timed out loading saved projects", func(ctx context.Context) (bool, error) {
		var page []projectLink
		if err := s.Execute(ctx, savedProjectList, []any{url}, &page); err != nil || page == nil {
			return false, err
		}
		if len(page) == 0 {
			return false, errors.New("no editable projects found on MakePlayingCards")
		}
		links = page
		return !bytes.Equal(previous, links[0].Link), nil
	})
	return links, err
}

func (d *editor) waitForEditor(s *browser.Safari, name string) error {
	return d.waitForSafari("the selected project did not open in the card editor", func(ctx context.Context) (bool, error) {
		var page struct{ Origin, SSID, Name string }
		err := s.Evaluate(ctx, `({
			origin: location.origin,
			ssid: new URL(location.href).searchParams.get("ssid"),
			name: document.readyState === "complete" && typeof window.oTrackerBar?.setFlow === "function"
				? document.getElementById("txt_temporaryname")?.value : ""
		})`, &page)
		if err != nil || page.Origin != d.site.BaseURL || page.SSID == "" || page.Name == "" {
			return false, err
		}
		if !slices.Equal(strings.Fields(page.Name), strings.Fields(name)) {
			return false, errors.New("the open project name does not match the selected project")
		}
		d.projectName = page.Name
		d.ssid = page.SSID
		return true, nil
	})
}
