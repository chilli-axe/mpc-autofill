package printing

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"mpc-autofill/internal/browser"
	"mpc-autofill/internal/fulfillment"
	"mpc-autofill/internal/images"
	"mpc-autofill/internal/order"
	"mpc-autofill/internal/planning"
)

const fixtureDir = "../../../testdata/cards"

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

func readTestOrder(t *testing.T, data string) planning.PlannedProject {
	t.Helper()
	path := filepath.Join(t.TempDir(), "order.xml")
	if err := os.WriteFile(path, []byte(data), 0600); err != nil {
		t.Fatal(err)
	}
	parsed, err := order.ReadXML(path)
	if err != nil {
		t.Fatal(err)
	}
	return planning.PlannedProject(parsed)
}

func checkFace(t *testing.T, d *editor, layer string, files []string) {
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
		pid, err := images.Identity(filepath.Join(fixtureDir, name))
		if err != nil {
			t.Fatal(err)
		}
		if len(face.slots[i]) == 0 || face.slots[i][0]["SourceID"] != pid {
			t.Errorf("%s slot %d does not contain %s", layer, i, name)
		}
	}
}

func checkReview(t *testing.T, ctx context.Context, b *browser.Browser, link string, quantity int) {
	t.Helper()
	if err := b.Navigate(ctx, link); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(ctx, 40*time.Second)
	defer cancel()
	var count int
	tick := time.NewTicker(300 * time.Millisecond)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			t.Errorf("review showed %d cards, expected %d", count, quantity)
			return
		case <-tick.C:
			err := b.Evaluate(ctx, "document.querySelectorAll(\".m-itemside\").length", &count)
			if err != nil && !errors.Is(err, browser.ErrNavigation) {
				t.Errorf("reading review: %v", err)
				return
			}
			if count == quantity {
				return
			}
		}
	}
}

func TestLiveGuestProjects(t *testing.T) {
	if os.Getenv("MPC_TEST_PRINTING") != "1" {
		t.Skip("set MPC_TEST_PRINTING=1 to create guest projects with the printing sites")
	}
	name := os.Getenv("MPC_TEST_BROWSER")
	if name == "" {
		name = "chrome"
	}
	for _, site := range append([]Config{MakePlayingCards}, PrinterStudio...) {
		for _, fixture := range guestOrders {
			t.Run(site.Name+"/"+fixture.name, func(t *testing.T) {
				ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
				defer cancel()
				order := readTestOrder(t, fixture.xml)
				b, err := browser.Launch(ctx, name, "")
				if err != nil {
					t.Fatal(err)
				}
				defer b.Close()
				d := newTestEditor(t, ctx, site)
				defer d.Close()

				var link string
				d.openReview = func(url string) error { link = url; return nil }
				if _, err := d.fulfill(order, fulfillment.New); err != nil {
					t.Fatal(err)
				}
				if d.skipped != 0 {
					t.Errorf("skipped %d images", d.skipped)
				}
				checkReview(t, ctx, b, link, len(order.Cards))
				checkFace(t, d, "front", fixture.fronts)
				checkFace(t, d, "back", fixture.backs)
			})
		}
	}
}
