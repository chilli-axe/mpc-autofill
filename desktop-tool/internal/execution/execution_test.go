package execution

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"mpc-autofill/internal/collection"
	"mpc-autofill/internal/fulfillment"
	"mpc-autofill/internal/images"
	"mpc-autofill/internal/logging"
	"mpc-autofill/internal/order"
	"mpc-autofill/internal/project"
	"mpc-autofill/internal/site"
)

type fakeDriver struct {
	download    func(images.Batch) <-chan images.Download
	sizes       []int
	closed      bool
	reviewError error
}

func (d *fakeDriver) Close() { d.closed = true }

func (d *fakeDriver) Fulfill(_ context.Context, r fulfillment.Request, p fulfillment.Progress) (*fulfillment.Result, error) {
	if r.Mode != fulfillment.New {
		return nil, fmt.Errorf("unexpected mode %s", r.Mode)
	}
	n := len(r.Project.Cards)
	d.sizes = append(d.sizes, n)
	fronts := make([]order.Image, n)
	for i, card := range r.Project.Cards {
		fronts[i] = card.Front
	}
	batch := images.Group(fronts)
	p.SetImageTotal(len(batch))
	processed := 0
	for image := range d.download(batch) {
		if image.Err != nil {
			return nil, image.Err
		}
		if image.PID == "" || len(image.Slots) != n {
			return nil, fmt.Errorf("unexpected image for %d cards: %+v", n, image)
		}
		processed++
		p.Downloaded()
		p.CompleteImage()
	}
	if processed != 1 {
		return nil, fmt.Errorf("expected one unique front, got %d", processed)
	}
	logging.Info.Println("Project complete")
	result := &fulfillment.Result{Project: project.Project{Quantity: n, ReviewURL: fmt.Sprintf("review/%d", len(d.sizes))}, Mode: r.Mode}
	if len(d.sizes) == 2 {
		return result, d.reviewError
	}
	return result, nil
}

func TestNonInteractiveProjects(t *testing.T) {
	for _, tc := range []struct {
		name        string
		reviewError error
		splitSize   int
		want        []int
	}{
		{"automatic split", nil, 0, []int{612, 388}},
		{"stop after failed review", errors.New("review failed"), 400, []int{400, 400}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			dir := t.TempDir()
			path := filepath.Join(dir, "deck.xml")
			data, err := os.ReadFile("../../testdata/cards/test_image.png")
			if err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(filepath.Join(dir, "front"), data, 0600); err != nil {
				t.Fatal(err)
			}
			slots := make([]string, 1000)
			for i := range slots {
				slots[i] = fmt.Sprint(i)
			}
			xml := "<order><details><quantity>1000</quantity></details><fronts><card><id>front</id><sourceType>Local File</sourceType><slots>" + strings.Join(slots, ",") + "</slots></card></fronts><cardback>back</cardback></order>"
			if err := os.WriteFile(path, []byte(xml), 0600); err != nil {
				t.Fatal(err)
			}
			d := &fakeDriver{reviewError: tc.reviewError}
			run := Execution{
				Sites: site.Registry{{
					Name:               "Test",
					CheckCompatibility: func(order.Printing) error { return nil },
					NewDriver: func(opts fulfillment.Options) fulfillment.SiteDriver {
						if !opts.SkipReview || opts.SaveThreshold != 0 {
							t.Fatalf("unexpected guest options %+v", opts)
						}
						d.download = opts.Download
						return d
					},
				}},
				Collector: collection.Collector{Inputs: collection.Inputs{
					Directory: dir, Site: "test", Level: "ERROR", Debug: true, AllowSleep: true, Threshold: 5, DPI: 800, Quality: 95, SplitSize: tc.splitSize,
				}},
			}
			results, err := run.Run(context.Background(), nil, true)
			if err != tc.reviewError || !d.closed || !slices.Equal(d.sizes, tc.want) {
				t.Fatalf("driver %+v, error %v", d, err)
			}
			if len(results) != 2 || results[0].ReviewURL != "review/1" || results[1].ReviewURL != "review/2" {
				t.Fatal(results)
			}
			log, err := os.ReadFile(filepath.Join(dir, "autofill_log.txt"))
			if err != nil {
				t.Fatal(err)
			}
			text := string(log)
			const reminder = "Please review your project"
			if tc.reviewError == nil && (strings.Count(text, reminder) != 1 || strings.Index(text, reminder) < strings.LastIndex(text, "Project complete")) {
				t.Fatalf("expected one final reminder, got %q", text)
			}
			if tc.reviewError != nil && strings.Contains(text, reminder) {
				t.Fatal("unexpected completion reminder")
			}
		})
	}
}
