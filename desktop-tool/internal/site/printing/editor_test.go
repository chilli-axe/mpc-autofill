package printing

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"net/http"
	"path/filepath"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/go-rod/rod/lib/cdp"
	"mpc-autofill/internal/browser"
	"mpc-autofill/internal/fulfillment"
	"mpc-autofill/internal/images"
	"mpc-autofill/internal/logging"
	"mpc-autofill/internal/order"
	"mpc-autofill/internal/planning"
	"mpc-autofill/internal/project"
)

type transport func(*http.Request) (*http.Response, error)

func (f transport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func response(r *http.Request, text string) *http.Response {
	return &http.Response{Request: r, StatusCode: 200, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(text))}
}

type testProgress struct{ totalImages, downloaded, uploaded int }

func (p *testProgress) SetState(string, string) {}
func (p *testProgress) SetActivity(string)      {}
func (p *testProgress) SetImageTotal(n int)     { p.totalImages = n }
func (p *testProgress) Downloaded()             { p.downloaded++ }
func (p *testProgress) CompleteImage()          { p.uploaded++ }

func testOptions(t *testing.T, ctx context.Context) fulfillment.Options {
	resolver := images.Resolver{Directory: fixtureDir}
	downloads := images.NewQueue(ctx, resolver.Resolve)
	t.Cleanup(downloads.Close)
	return fulfillment.Options{Download: downloads.Download}
}

func newTestEditor(t *testing.T, ctx context.Context, site Config) *editor {
	return &editor{Driver: NewDriver(site, testOptions(t, ctx)), ctx: ctx, progress: &testProgress{}}
}

type tab struct {
	replies chan []byte
	url     string
	updated bool
}

func (tab *tab) Read() ([]byte, error) {
	data, ok := <-tab.replies
	if !ok {
		return nil, io.EOF
	}
	return data, nil
}

func (tab *tab) Send(data []byte) error {
	var request struct {
		ID     int
		Method string
		Params map[string]any
	}
	if err := json.Unmarshal(data, &request); err != nil {
		return err
	}
	var result any = map[string]any{}
	switch request.Method {
	case "Page.navigate":
		tab.url = request.Params["url"].(string)
	case "Runtime.evaluate":
		state := pageState{Origin: MakePlayingCards.BaseURL, Logout: tab.url != ""}
		if strings.HasSuffix(tab.url, "dn_temporary_designes.aspx") {
			state.SSID = "saved"
		}
		result = map[string]any{"result": map[string]any{"value": state}}
	case "Network.getCookies":
		result = map[string]any{"cookies": []browser.Cookie{
			{Name: "__pcunck", Value: "abc", Domain: "www.makeplayingcards.com", Path: "/", HTTPOnly: true},
			{Name: "g_state", Value: `{"i_l":0}`, Domain: "www.makeplayingcards.com", Path: "/"},
			{Name: "__cflb", Value: "lb", Domain: ".makeplayingcards.com", Path: "/"},
			{Name: "__pcimvc", Value: "visitor", Domain: "www.makeplayingcards.com", Path: "/"},
			{Name: "ASP.NET_SessionId", Value: "session", Domain: "www.makeplayingcards.com", Path: "/"},
			{Name: "unknown", Value: "xyz", Domain: "www.makeplayingcards.com", Path: "/"},
			{Name: "__pcunck", Value: "other", Domain: "www.printerstudio.com", Path: "/"},
			{Name: "ASP.NET_SessionId", Value: "other", Domain: "www.printerstudio.co.uk", Path: "/"},
			{Name: "ASP.NET_SessionId", Value: "xyz", Domain: "elsewhere.test", Path: "/"},
			{Name: "ASP.NET_SessionId", Value: "xyz", Domain: "cd2.makeplayingcards.com", Path: "/"},
		}}
	case "Network.setCookie":
		tab.updated = request.Params["name"] == "ASP.NET_SessionId" && request.Params["value"] == "changed"
		result = map[string]bool{"success": tab.updated}
	default:
		return fmt.Errorf("unexpected CDP method %s", request.Method)
	}
	reply, err := json.Marshal(map[string]any{"id": request.ID, "result": result})
	if err != nil {
		return err
	}
	tab.replies <- reply
	return nil
}

func testDriver(t *testing.T) (*editor, *tab) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	t.Cleanup(cancel)
	d := newTestEditor(t, ctx, MakePlayingCards)
	tab := &tab{replies: make(chan []byte)}
	t.Cleanup(func() { close(tab.replies) })
	d.browser = &browser.Browser{Session: &browser.Chromium{Client: cdp.New().Start(tab)}}
	return d, tab
}

func TestMissingSessionCookie(t *testing.T) {
	for host, missing := range map[string]string{
		"www.printerstudio.com":   "ASP.NET_SessionId",
		"www.printerstudio.co.uk": "__pcunck",
	} {
		d, _ := testDriver(t)
		d.site.BaseURL = "https://" + host
		if err := d.importCookies(d.ctx); err == nil || !strings.Contains(err.Error(), missing) {
			t.Errorf("expected missing %s for %s, got %v", missing, host, err)
		}
	}
}

func TestSelectProject(t *testing.T) {
	d, tab := testDriver(t)
	if err := d.authenticate(fulfillment.Append); err != nil {
		t.Fatal(err)
	}
	if tab.url != "about:blank" || d.ssid != "saved" {
		t.Fatal("failed to select saved project")
	}
	for host, want := range map[string]string{
		"www.makeplayingcards.com": "__pcunck=abc; ASP.NET_SessionId=session",
		"cd2.makeplayingcards.com": "",
		"elsewhere.test":           "",
	} {
		req, _ := http.NewRequest("GET", "https://"+host+"/", nil)
		for _, c := range d.client.Jar.Cookies(req.URL) {
			req.AddCookie(c)
		}
		if got := req.Header.Get("Cookie"); got != want {
			t.Errorf("%s cookies = %q, want %q", host, got, want)
		}
	}
}

func TestSaveLoginDiagnostics(t *testing.T) {
	var logs bytes.Buffer
	defer logging.Debug.SetOutput(logging.Debug.Writer())
	logging.Debug.SetOutput(&logs)
	d, _ := testDriver(t)
	if err := d.importCookies(d.ctx); err != nil {
		t.Fatal(err)
	}
	d.ssid = "private-project"
	d.client.Transport = transport(func(r *http.Request) (*http.Response, error) {
		resp := response(r, "<Values><Value>LOGIN</Value></Values>")
		resp.Header.Add("Set-Cookie", "ASP.NET_SessionId=replacement; Path=/")
		return resp, nil
	})
	if _, err := d.postDesign("project_save", nil); err == nil || err.Error() != "project_save failed: LOGIN" {
		t.Fatal(err)
	}
	for _, want := range []string{"Browser cookie ASP.NET_SessionId", "dn_project_save.aspx: [__pcunck ASP.NET_SessionId]", "Set-Cookie www.makeplayingcards.com/design/dn_project_save.aspx: ASP.NET_SessionId changed"} {
		if !strings.Contains(logs.String(), want) {
			t.Errorf("missing %q in %s", want, logs.String())
		}
	}
	for _, secret := range []string{"abc", "session", "replacement", d.ssid} {
		if strings.Contains(logs.String(), secret) {
			t.Errorf("logged %q", secret)
		}
	}
}

func editorPage(layer string, n int) string {
	data, _ := json.Marshal(map[string]any{"Base": projectFace{Layer: layer, DesignCount: n, TotalCount: 2, UserName: "user", UnpickInfo: `[{"Width":100,"Height":120,"Resolution":300,"ApplyMask":0,"AutoDirection":1}]`}})
	return `<input id="hdParameter" value="` + html.EscapeString(string(data)) + `">`
}

func TestAuthenticatedOrder(t *testing.T) {
	d, tab := testDriver(t)
	d.SaveThreshold = 2

	card := order.Image{ID: "test_image.png", Source: "Local File"}
	o := planning.PlannedProject{Name: "Example", Printing: order.Printing{Stock: "(S30) Standard Smooth", Foil: true}, Cards: []order.Card{{Front: card, Back: card}, {Front: card, Back: card}}}
	pid, err := images.Identity(filepath.Join(fixtureDir, card.ID))
	if err != nil {
		t.Fatal(err)
	}
	var uploads, saves, writes int
	var previous string
	d.client.Transport = transport(func(r *http.Request) (*http.Response, error) {
		path := filepath.Base(r.URL.Path)
		if r.URL.Host == "www.makeplayingcards.com" {
			for _, name := range []string{"__pcunck", "ASP.NET_SessionId"} {
				if cookie, err := r.Cookie(name); err != nil || cookie.Value == "" {
					t.Errorf("missing %s on %s", name, path)
				}
			}
		}
		last := previous
		previous = path
		switch path {
		case "custom-blank-card.html":
			return response(r, `<input id="hidd_itemid" value="item"><select id="dro_paper_type"><option value="s">(S30) Standard Smooth</option></select><select id="dro_choosesize"><option value="36"></option><option value="18"></option></select>`), nil
		case "pro_item_process_flow.aspx":
			q := r.URL.Query()
			if q.Get("pcs") != "18" || q.Get("producteffectno") != "EF_055" || q.Get("attachno") != "s" {
				t.Error(q)
			}
			resp := response(r, "")
			resp.Header.Set("Location", "/editor?ssid=abc")
			resp.StatusCode = 302
			return resp, nil
		case "editor":
			return response(r, ""), nil
		case "dn_playingcards_mode_nf.aspx", "dn_playingcards_mode_nb.aspx":
			if r.Method == "GET" {
				return response(r, `<input type="hidden" name="hidd_packing_condition_info" value='{"AttachNo":"a","PackingNo":"b"}'><select id="dro_total_count"><option value="18">18</option></select>`), nil
			}
			if r.FormValue("hidd_totalcount") != "2" || strings.HasSuffix(path, "nb.aspx") && r.FormValue("hidd_design_count") != "1" {
				t.Error(r.Form)
			}
			return response(r, ""), nil
		case "dn_playingcards_front_dynamic.aspx":
			return response(r, editorPage("front", 2)), nil
		case "dn_playingcards_back_dynamic.aspx":
			return response(r, editorPage("back", 1)), nil
		case "ck_product.ashx":
			if r.FormValue("co") != pid {
				t.Error("wrong PID")
			}
			return response(r, "missing"), nil
		case "up_product.aspx":
			uploads++
			file, h, err := r.FormFile("fileData")
			if err != nil {
				return nil, err
			}
			file.Close()
			if h.Filename != card.ID || r.FormValue("un") != "user" {
				t.Error("invalid multipart fields")
			}
			return response(r, `<input id="hidd_image_info" value='{"ID":"`+pid+`"}'>`), nil
		case "dn_product_analysis_photo.aspx":
			if r.FormValue("dpi") != "300" || r.FormValue("photoindex") != "0" {
				t.Error(r.Form)
			}
			return response(r, `<Values><Value>{"CropInfo":{"SourceID":"`+pid+`"}}</Value></Values>`), nil
		case "dn_keep_transition_data.aspx":
			writes++
			if strings.Count(r.FormValue("frontCropInfo"), pid) != 2 && strings.Count(r.FormValue("backCropInfo"), pid) != 1 {
				t.Error("missing crops", r.Form)
			}
		case "dn_project_save.aspx":
			if last != "dn_keep_transition_data.aspx" || !strings.HasPrefix(r.FormValue("name"), "Example ") {
				t.Error("incorrect save sequence")
			}
			saves++
		default:
			return nil, fmt.Errorf("unexpected request %s", path)
		}
		if path == "dn_project_save.aspx" {
			if r.URL.Query().Get("ssid") != "abc" {
				t.Error("save changed the editor session")
			}
			resp := response(r, "<Values><Value>0123456789ABCDEF0123456789ABCDEF</Value></Values>")
			if saves == 1 {
				resp.Header.Add("Set-Cookie", "ASP.NET_SessionId=changed; Path=/; HttpOnly; Secure")
			}
			return resp, nil
		}
		return response(r, "<Values><Value>SUCCESS</Value></Values>"), nil
	})
	if _, err = d.fulfill(o, fulfillment.New); err != nil {
		t.Fatal(err)
	}
	if p := d.progress.(*testProgress); p.totalImages != 2 || p.downloaded != 2 || p.uploaded != 2 {
		t.Fatal(p)
	}
	if uploads != 2 || writes != 4 || saves != 2 || !tab.updated || !strings.HasSuffix(tab.url, "dn_preview_layout.aspx?ssid=abc") {
		t.Fatal(uploads, writes, saves, tab)
	}
}

func TestRefusedWriteStopsSave(t *testing.T) {
	d, _ := testDriver(t)
	d.face = &projectFace{Layer: "front"}
	d.client.Transport = transport(func(r *http.Request) (*http.Response, error) {
		if !strings.Contains(r.URL.Path, "keep_transition_data") {
			t.Error("unexpected save")
		}
		return response(r, "<Values><Value>ERROR</Value></Values>"), nil
	})
	if d.saveToAccount() == nil {
		t.Fatal("accepted refused write")
	}
}

func TestDesignWriteResponses(t *testing.T) {
	const id = "abcdef0123456789abcdef0123456789"
	for _, tc := range []struct {
		action, value string
		accepted      bool
	}{
		{"keep_transition_data", "SUCCESS", true},
		{"keep_transition_data", id, false},
		{"project_save", "SUCCESS", true},
		{"project_save", id, true},
		{"project_save", "", false},
		{"project_save", "ERROR", false},
		{"project_save", id[:31], false},
		{"project_save", id + "0", false},
		{"project_save", id[:31] + "G", false},
	} {
		d, _ := testDriver(t)
		d.client.Transport = transport(func(r *http.Request) (*http.Response, error) {
			return response(r, "<Values><Value>"+tc.value+"</Value></Values>"), nil
		})
		if _, err := d.postDesign(tc.action, nil); (err == nil) != tc.accepted {
			t.Errorf("%s response %q: expected accepted=%t, got %v", tc.action, tc.value, tc.accepted, err)
		}
	}
}

func TestRetriesAndReuse(t *testing.T) {
	d, _ := testDriver(t)
	d.face = &projectFace{Layer: "front", slots: [][]imageInfo{{{"SourceID": "old", "Rotate": 90}}, {nil}, {nil}}, images: map[string]imageInfo{}, layout: imageInfo{}}
	var calls atomic.Int32
	d.client.Transport = transport(func(r *http.Request) (*http.Response, error) {
		calls.Add(1)
		resp := response(r, "")
		resp.StatusCode = 520
		return resp, nil
	})
	downloads := make(chan images.Download, 3)
	for i, pid := range []string{"old", "new", "other"} {
		downloads <- images.Download{PID: pid, Slots: []int{i}}
	}
	close(downloads)
	if err := d.processImages(downloads); err != nil {
		t.Fatal(err)
	}
	if p := d.progress.(*testProgress); p.downloaded != 3 || p.uploaded != 3 {
		t.Fatal(p)
	}
	if calls.Load() != 6 || d.uploadLimit != 1 || d.face.slots[0][0]["Rotate"] != 90 {
		t.Fatal(calls.Load(), d.uploadLimit)
	}
}

func TestExpandSharedBack(t *testing.T) {
	d, _ := testDriver(t)
	d.face = &projectFace{Layer: "front"}
	loads := 0
	d.client.Transport = transport(func(r *http.Request) (*http.Response, error) {
		switch filepath.Base(r.URL.Path) {
		case "dn_keep_transition_data.aspx":
			return response(r, "<Values><Value>SUCCESS</Value></Values>"), nil
		case "dn_playingcards_back_dynamic.aspx":
			loads++
			if loads == 1 {
				value := `{"Base":{"Layer":"back","DesignCount":1,"CropInfo":"[[{\"SourceID\":\"old\"}]]","ImageInfo":"[{\"ID\":\"old\"}]"}}`
				return response(r, `<input id="hdParameter" value="`+html.EscapeString(value)+`">`), nil
			}
			return response(r, editorPage("back", 3)), nil
		case "dn_playingcards_mode_nb.aspx":
			if r.Method == "POST" && r.FormValue("hidd_design_count") != "3" {
				t.Error("expected different backs")
			}
			return response(r, ""), nil
		default:
			return nil, fmt.Errorf("unexpected request %s", r.URL)
		}
	})
	backs := []order.Image{{}, {}, {ID: "new"}}
	if err := d.pageToBacks(backs); err != nil {
		t.Fatal(err)
	}
	if d.face.slots[1][0]["SourceID"] != "old" || d.face.images["old"] == nil {
		t.Fatal("lost original back")
	}
}

func TestGuestOrder(t *testing.T) {
	d := NewDriver(MakePlayingCards, testOptions(t, context.Background()))
	defer d.Close()

	card := order.Image{ID: "test_image.png", Source: "Local File"}
	plan := planning.PlannedProject{Name: "Guest", Printing: order.Printing{Stock: "(S30) Standard Smooth"}, Cards: []order.Card{{Front: card, Back: card}}}
	pid, err := images.Identity(filepath.Join(fixtureDir, card.ID))
	if err != nil {
		t.Fatal(err)
	}
	writes := 0
	d.client.Transport = transport(func(r *http.Request) (*http.Response, error) {
		switch filepath.Base(r.URL.Path) {
		case "custom-blank-card.html":
			if _, err := r.Cookie("sid"); err == nil {
				t.Error("guest session reused")
			}
			return response(r, `<input id="hidd_itemid" value="i"><select id="dro_paper_type"><option value="a">(S30) Standard Smooth</option></select><select id="dro_choosesize"><option value="18"></option></select>`), nil
		case "pro_item_process_flow.aspx":
			resp := response(r, "")
			resp.StatusCode = 302
			resp.Header.Set("Location", "/editor?ssid=guest")
			resp.Header.Add("Set-Cookie", "sid=project; Path=/")
			return resp, nil
		case "editor":
			if _, err := r.Cookie("sid"); err != nil {
				t.Error("missing guest cookie")
			}
			return response(r, ""), nil
		case "dn_playingcards_mode_nf.aspx", "dn_playingcards_mode_nb.aspx":
			return response(r, `<input type="hidden" name="hidd_packing_condition_info" value='{"AttachNo":"a","PackingNo":"b"}'><select id="dro_total_count"><option value="18"></option></select>`), nil
		case "dn_playingcards_front_dynamic.aspx":
			return response(r, editorPage("front", 1)), nil
		case "dn_playingcards_back_dynamic.aspx":
			return response(r, editorPage("back", 1)), nil
		case "ck_product.ashx":
			return response(r, `{"ID":"`+pid+`"}`), nil
		case "dn_product_analysis_photo.aspx":
			return response(r, `<Values><Value>{"CropInfo":{"SourceID":"`+pid+`"}}</Value></Values>`), nil
		case "dn_keep_transition_data.aspx":
			writes++
			if !strings.Contains(r.FormValue("frontCropInfo")+r.FormValue("backCropInfo"), pid) {
				t.Error("missing guest image")
			}
			return response(r, "<Values><Value>SUCCESS</Value></Values>"), nil
		default:
			return nil, fmt.Errorf("unexpected request %s", r.URL)
		}
	})
	d.openReview = func(link string) error {
		if !strings.HasSuffix(link, "?ssid=guest") {
			t.Fatal(link)
		}
		return nil
	}
	request := fulfillment.Request{Project: plan, Mode: fulfillment.New}
	result, err := d.Fulfill(context.Background(), request, &testProgress{})
	if err != nil {
		t.Fatal(err)
	}
	want := fulfillment.Result{Project: project.Project{Name: plan.Name, Site: d.site.Name, Quantity: 1, Printing: plan.Printing, ReviewURL: d.site.BaseURL + "/design/dn_preview_layout.aspx?ssid=guest"}, Mode: fulfillment.New}
	if *result != want {
		t.Fatalf("result = %+v, want %+v", result, want)
	}
	if d.browser != nil || writes != 2 {
		t.Fatal("unexpected guest flow")
	}
	reviewErr := errors.New("could not open review")
	d.openReview = func(string) error { return reviewErr }
	result, err = d.Fulfill(context.Background(), request, &testProgress{})
	if err != reviewErr || result == nil || *result != want {
		t.Fatalf("expected reviewable project on error, got %+v, %v", result, err)
	}
}

func TestSavedProject(t *testing.T) {
	for _, tc := range []struct {
		name   string
		method fulfillment.Mode
	}{
		{"append", fulfillment.Append},
		{"continue", fulfillment.Continue},
	} {
		t.Run(tc.name, func(t *testing.T) {
			d, tab := testDriver(t)

			d.SaveThreshold = 5
			first := order.Image{ID: "test_image.png"}
			second := order.Image{ID: "Simple Lotus.png"}
			pid, err := images.Identity(filepath.Join(fixtureDir, first.ID))
			if err != nil {
				t.Fatal(err)
			}
			next, err := images.Identity(filepath.Join(fixtureDir, second.ID))
			if err != nil {
				t.Fatal(err)
			}
			cards := []order.Image{second}
			if tc.method == fulfillment.Continue {
				cards = []order.Image{first, second}
			}
			plan := planning.PlannedProject{Name: "saved"}
			for _, card := range cards {
				plan.Cards = append(plan.Cards, order.Card{Front: card, Back: card})
			}
			counts := map[string]int{"front": 1, "back": 1}
			written := map[string]int{}
			saves := 0
			d.client.Transport = transport(func(r *http.Request) (*http.Response, error) {
				if r.URL.Query().Get("ssid") != "saved" {
					t.Errorf("unexpected project for %s", r.URL.Path)
				}
				switch path := filepath.Base(r.URL.Path); path {
				case "dn_playingcards_mode_nf.aspx", "dn_playingcards_mode_nb.aspx":
					if r.Method == "GET" {
						return response(r, `<input type="hidden" name="hidd_packing_condition_info" value='{"AttachNo":"a","PackingNo":"b"}'><select id="dro_total_count"><option value="18">18</option></select>`), nil
					}
					if r.FormValue("hidd_totalcount") != "2" || r.FormValue("hidd_design_count") != "2" {
						t.Error(r.Form)
					}
					if strings.HasSuffix(path, "nf.aspx") {
						counts["front"] = 2
					} else {
						counts["back"] = 2
					}
				case "dn_playingcards_front_dynamic.aspx", "dn_playingcards_back_dynamic.aspx":
					layer := strings.Split(path, "_")[2]
					face := projectFace{Layer: layer, DesignCount: counts[layer], TotalCount: counts[layer], UnpickInfo: "[{}]",
						CropInfo: `[[{"SourceID":"` + pid + `"}]]`, ImageInfo: `[{"ID":"` + pid + `"},{"ID":"` + next + `"}]`}
					data, err := json.Marshal(map[string]any{"Base": face})
					return response(r, `<input id="hdParameter" value="`+html.EscapeString(string(data))+`">`), err
				case "dn_product_analysis_photo.aspx":
					if r.FormValue("photoindex") != "1" || !strings.Contains(r.FormValue("source"), next) {
						t.Error("replaced the wrong slot", r.Form)
					}
					return response(r, `<Values><Value>{"CropInfo":{"SourceID":"`+next+`"}}</Value></Values>`), nil
				case "dn_keep_transition_data.aspx":
					layer := "front"
					if r.FormValue("backCropInfo") != "" {
						layer = "back"
					}
					if got := r.FormValue(layer + "CropInfo"); got != `[[{"SourceID":"`+pid+`"}],[{"SourceID":"`+next+`"}]]` {
						t.Errorf("wrong %s assignments: %s", layer, got)
					}
					written[layer]++
				case "dn_project_save.aspx":
					saves++
				default:
					return nil, fmt.Errorf("unexpected request %s", path)
				}
				return response(r, "<Values><Value>SUCCESS</Value></Values>"), nil
			})
			if _, err := d.fulfill(plan, tc.method); err != nil {
				t.Fatal(err)
			}
			if d.skipped != 0 || saves != 2 || written["front"] != 2 || written["back"] != 2 || !strings.HasSuffix(tab.url, "dn_preview_layout.aspx?ssid=saved") {
				t.Fatal(d.skipped, saves, written, tab.url)
			}
		})
	}
}

func TestAutosaveAfterSkippedImages(t *testing.T) {
	for _, threshold := range []int{0, 1, 2, 5} {
		t.Run(fmt.Sprint(threshold), func(t *testing.T) {
			d, _ := testDriver(t)
			d.SaveThreshold = threshold
			d.face = &projectFace{Layer: "front", slots: make([][]imageInfo, 5), images: map[string]imageInfo{}, layout: imageInfo{}}
			for _, id := range []string{"a", "b", "c"} {
				d.face.images[id] = imageInfo{"ID": id}
			}
			var saves []int
			assigned := 0
			d.client.Transport = transport(func(r *http.Request) (*http.Response, error) {
				switch filepath.Base(r.URL.Path) {
				case "dn_product_analysis_photo.aspx":
					var source imageInfo
					if err := json.Unmarshal([]byte(r.FormValue("source")), &source); err != nil {
						return nil, err
					}
					return response(r, fmt.Sprintf(`<Values><Value>{"CropInfo":{"SourceID":"%s"}}</Value></Values>`, source["ID"])), nil
				case "dn_keep_transition_data.aspx":
					assigned = strings.Count(r.FormValue("frontCropInfo"), "SourceID")
				case "dn_project_save.aspx":
					saves = append(saves, assigned)
				default:
					return nil, fmt.Errorf("unexpected request %s", r.URL.Path)
				}
				return response(r, "<Values><Value>SUCCESS</Value></Values>"), nil
			})
			downloads := make(chan images.Download, 5)
			for i, id := range []string{"a", "", "b", "c", ""} {
				image := images.Download{PID: id, Slots: []int{i}}
				if id == "" {
					image.Err = io.ErrUnexpectedEOF
				}
				downloads <- image
			}
			close(downloads)
			if err := d.processImages(downloads); err != nil {
				t.Fatal(err)
			}
			want := map[int][]int{0: nil, 1: {1, 2, 3}, 2: {2, 3}, 5: {3}}
			if !slices.Equal(saves, want[threshold]) || d.skipped != 2 {
				t.Fatalf("saved after %v assignments, skipped %d images", saves, d.skipped)
			}
		})
	}
}

func TestSkipReview(t *testing.T) {
	d := newTestEditor(t, context.Background(), MakePlayingCards)
	d.SkipReview = true
	d.openReview = func(string) error {
		t.Fatal("unexpected browser launch")
		return nil
	}
	if err := d.review("guest", false); err != nil {
		t.Fatal(err)
	}
}
