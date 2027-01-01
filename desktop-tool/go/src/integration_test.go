package src

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/go-rod/rod/lib/cdp"
)

const fixtureDir = "../../tests/cards"

var guestOrders = []struct {
	name, xml     string
	fronts, backs []string
}{
	{"shared", `<order>
		<details><quantity>3</quantity><stock>(S30) Standard Smooth</stock></details>
		<fronts>
			<card><id>test_image.png</id><slots>0</slots></card>
			<card><id>Simple Lotus.png</id><slots>1,2</slots></card>
		</fronts>
		<cardback>test_image.png</cardback>
	</order>`, []string{"test_image.png", "Simple Lotus.png", "Simple Lotus.png"}, []string{"test_image.png"}},
	{"multiple", `<order>
		<details><quantity>4</quantity><stock>(M31) Linen</stock></details>
		<fronts>
			<card><id>test_image.png</id><sourceType>Local File</sourceType><slots>0,3</slots></card>
			<card><id>Simple Lotus.png</id><slots>1,2</slots></card>
		</fronts>
		<backs><card><id>Simple Lotus.png</id><slots>1</slots></card></backs>
		<cardback>test_image.png</cardback>
	</order>`, []string{"test_image.png", "Simple Lotus.png", "Simple Lotus.png", "test_image.png"}, []string{"test_image.png", "Simple Lotus.png", "test_image.png", "test_image.png"}},
}

func readTestOrder(t *testing.T, site TargetSite, data string) CardOrder {
	t.Helper()
	path := filepath.Join(t.TempDir(), "order.xml")
	if err := os.WriteFile(path, []byte(data), 0600); err != nil {
		t.Fatal(err)
	}
	order, err := ReadOrder(path, site)
	if err != nil {
		t.Fatal(err)
	}
	return order
}

func checkFace(t *testing.T, d *HTTPDriver, layer string, files []string) {
	t.Helper()
	face, err := d.loadFace(layer)
	if err != nil {
		t.Errorf("reopening %s: %v", layer, err)
		return
	}
	if face.DesignCount != len(files) {
		t.Errorf("%s has %d designs, want %d", layer, face.DesignCount, len(files))
		return
	}
	for i, name := range files {
		pid, err := imagePID(filepath.Join(fixtureDir, name))
		if err != nil {
			t.Fatal(err)
		}
		if len(face.slots[i]) == 0 || face.slots[i][0]["SourceID"] != pid {
			t.Errorf("%s slot %d does not contain %s", layer, i, name)
		}
	}
}

func checkReview(t *testing.T, ctx context.Context, b *browser, link string, quantity int) {
	t.Helper()
	if err := b.navigate(ctx, link); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(ctx, 40*time.Second)
	defer cancel()
	var result struct{ Result struct{ Value int } }
	tick := time.NewTicker(300 * time.Millisecond)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			t.Errorf("review showed %d cards, expected %d", result.Result.Value, quantity)
			return
		case <-tick.C:
			err := b.browserSession.(*chromium).call(ctx, "Runtime.evaluate", map[string]any{"expression": `document.querySelectorAll(".m-itemside").length`}, &result)
			if err != nil && !errors.Is(err, cdp.ErrCtxDestroyed) && !errors.Is(err, cdp.ErrCtxNotFound) {
				t.Errorf("reading review: %v", err)
				return
			}
			if result.Result.Value == quantity {
				return
			}
		}
	}
}

func TestLiveGuestProjects(t *testing.T) {
	if os.Getenv("MPC_TEST_PRINTING") != "1" {
		t.Skip("set MPC_TEST_PRINTING=1 to create guest projects with the printing sites")
	}
	for _, site := range Sites {
		for _, fixture := range guestOrders {
			t.Run(site.Name+"/"+fixture.name, func(t *testing.T) {
				ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
				defer cancel()
				order := readTestOrder(t, site, fixture.xml)
				b, err := launchBrowser(ctx, "chrome", "")
				if err != nil {
					t.Fatal(err)
				}
				defer b.close()
				d := NewDriver(ctx, site)
				defer d.Close()
				d.CDN.Directory = fixtureDir
				var link string
				d.openReview = func(url string) error { link = url; return nil }
				if err := d.ExecuteOrder(order, NewProject); err != nil {
					t.Fatal(err)
				}
				if d.skipped != 0 {
					t.Errorf("skipped %d images", d.skipped)
				}
				checkReview(t, ctx, b, link, order.Quantity)
				checkFace(t, d, "front", fixture.fronts)
				checkFace(t, d, "back", fixture.backs)
			})
		}
	}
}
