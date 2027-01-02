package cli

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"mpc-autofill/internal/fulfillment"
	"mpc-autofill/internal/order"
	"mpc-autofill/internal/project"
)

func TestJSONInputError(t *testing.T) {
	var out strings.Builder
	cmd := newCommand(prompt{sites: testSites})
	cmd.SetOut(&out)
	cmd.SetArgs([]string{"--json", "--non-interactive", "--no-auto-save", "--allowsleep", "../../testdata/mangled.xml"})
	err := cmd.Execute()
	if err == nil {
		t.Fatal("expected invalid XML to fail")
	}
	var result runResult
	if err := json.Unmarshal([]byte(out.String()), &result); err != nil {
		t.Fatal(err)
	}
	if result.Projects == nil || len(result.Projects) != 0 || result.Error != err.Error() {
		t.Fatal(out.String())
	}
}

func TestJSONProjectResults(t *testing.T) {
	results := []fulfillment.Result{
		{Project: project.Project{Name: "Deck", Quantity: 612, Printing: order.Printing{Stock: "S30"}, ReviewURL: "first"}, Mode: fulfillment.New},
		{Project: project.Project{Name: "Deck", Quantity: 388, Printing: order.Printing{Stock: "S30"}, ReviewURL: "second"}, Mode: fulfillment.New, SkippedImages: 2},
	}
	for _, runErr := range []error{nil, errors.New("review failed")} {
		var out strings.Builder
		if err := writeJSON(&out, results, runErr); err != runErr {
			t.Fatal(err)
		}
		var got runResult
		if err := json.Unmarshal([]byte(out.String()), &got); err != nil {
			t.Fatal(err)
		}
		if len(got.Projects) != 2 || got.Projects[0].Quantity != 612 || got.Projects[1].Quantity != 388 || got.Projects[1].Stock != "S30" || (runErr == nil && got.Error != "") || (runErr != nil && got.Error != runErr.Error()) {
			t.Fatal(out.String())
		}
		for _, field := range []string{`"review_url":"first"`, `"review_url":"second"`, `"skipped_images":2`, `"mode":"new"`} {
			if !strings.Contains(out.String(), field) {
				t.Fatalf("missing %s in %s", field, out.String())
			}
		}
	}
}
