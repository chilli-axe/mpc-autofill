package printing

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"slices"
	"testing"
	"time"

	"mpc-autofill/internal/browser"
	"mpc-autofill/internal/fulfillment"
)

func TestMain(m *testing.M) {
	if browser.RunBrowserHost() {
		return
	}
	os.Exit(m.Run())
}

type testAccount struct{}

func (testAccount) Credentials() (string, string, error) {
	return "test@example.invalid", "test'&password", nil
}

func (testAccount) ChooseProject(choices []fulfillment.ProjectChoice) (int, error) {
	switch {
	case slices.Equal(choices, []fulfillment.ProjectChoice{{Label: "Test"}, {Label: "Test"}, {Label: "Next", Page: true}}):
		return 2, nil
	case slices.Equal(choices, []fulfillment.ProjectChoice{{Label: "Test"}, {Label: "Previous", Page: true}}):
		return 0, nil
	default:
		return 0, fmt.Errorf("unexpected project list: %v", choices)
	}
}

func TestBrowserSession(t *testing.T) {
	name := os.Getenv("MPC_TEST_BROWSER")
	if name == "" {
		t.Skip("set MPC_TEST_BROWSER to run against a local browser")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()
	review := make(chan string, 1)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		switch r.URL.Path {
		case "/login.aspx":
			if name == "safari" && r.Method == "GET" {
				fmt.Fprint(w, `<form method="post">
					<input name="email" id="txt_email">
					<input type="password" name="password" id="txt_password">
					<span class="bn_login"><a href="javascript:document.forms[0].submit()">Login</a></span>
				</form>`)
				return
			}
			if name == "safari" && (r.FormValue("email") != "test@example.invalid" || r.FormValue("password") != "test'&password") {
				t.Error("login form was not submitted correctly")
			}
			w.Header().Add("Set-Cookie", "ASP.NET_SessionId=initial; HttpOnly; Path=/")
			w.Header().Add("Set-Cookie", "__pcunck=initial; Path=/")
			fmt.Fprint(w, `<a href="/logout.aspx">Log out</a>`)
		case "/design/dn_temporary_designes.aspx":
			if name != "safari" {
				http.Redirect(w, r, "/edit?ssid=saved", http.StatusFound)
				return
			}
			const row = `<div class="bmbox">
				<span class="bmname">Test</span>
				<span class="bn_project_continue"><a href="/edit?ssid=%s">Edit</a></span>
			</div>`
			fmt.Fprint(w, `<script>
				setTimeout(() => document.getElementById("logout").href = "/logout.aspx", 650)
			</script><a id="logout">Log out</a><div id="divTemporaryBox">`)
			if r.URL.RawQuery == "" {
				fmt.Fprintf(w, row, "wrong")
				fmt.Fprintf(w, row, "other")
				fmt.Fprint(w, `</div><div id="Pager1"><a href="javascript:setTimeout(() => location.search = 'page=2', 700);void 0">Next</a></div>`)
			} else {
				fmt.Fprintf(w, row, "saved")
				fmt.Fprint(w, `</div><div id="Pager1"><a href="?page=1">Previous</a></div>`)
			}
		case "/edit":
			fmt.Fprint(w, `<input id="txt_temporaryname" value="Test"><script>setTimeout(() => window.oTrackerBar = {setFlow() {}}, 550)</script>`)
		case "/update":
			for _, name := range []string{"__pcunck", "ASP.NET_SessionId"} {
				if c, err := r.Cookie(name); err != nil || c.Value != "initial" {
					t.Errorf("missing %s cookie", name)
				}
			}
			w.Header().Add("Set-Cookie", "ASP.NET_SessionId=updated; Path=/; HttpOnly; SameSite=Lax; Max-Age=120")
			w.Header().Add("Set-Cookie", "__pcunck=; Max-Age=0; Path=/")
		case "/review":
			review <- r.Header.Get("Cookie")
		}
	}))
	defer server.Close()
	d := newTestEditor(t, ctx, Config{Name: MakePlayingCards.Name, BaseURL: server.URL})
	d.BrowserName = name
	d.Account = testAccount{}

	defer func() {
		if b := d.browser; b != nil {
			if b.Reviewing {
				b.Quit()
			} else {
				b.Close()
			}
		}
	}()
	if err := d.authenticate(fulfillment.Continue); err != nil {
		t.Fatal(err)
	}
	b := d.browser
	if name == "safari" && d.projectName != "Test" {
		t.Fatal("lost the saved project name")
	}
	if d.ssid != "saved" {
		t.Fatal(d.ssid)
	}
	req, err := http.NewRequestWithContext(ctx, "GET", server.URL+"/update", nil)
	if err != nil {
		t.Fatal(err)
	}
	resp, err := d.client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if err = d.review(server.URL+"/review", true); err != nil {
		t.Fatal(err)
	}
	d.Close()
	select {
	case got := <-review:
		if got != "ASP.NET_SessionId=updated" {
			t.Fatalf("review cookies: %q", got)
		}
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	if err = b.Evaluate(ctx, pageExpression, &pageState{}); err != nil {
		t.Fatalf("review closed with the CLI: %v", err)
	}
	b.Quit()
	d.browser = nil
	select {
	case <-b.Done:
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	if _, err = os.Stat(b.Profile); !os.IsNotExist(err) {
		t.Fatalf("temporary profile remains after browser exit: %v", err)
	}
}
