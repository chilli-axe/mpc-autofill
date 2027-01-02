package cli

import (
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"slices"
	"strings"
	"testing"

	"github.com/spf13/cobra"
	"mpc-autofill/internal/collection"
	"mpc-autofill/internal/fulfillment"
	"mpc-autofill/internal/order"
	"mpc-autofill/internal/planning"
	"mpc-autofill/internal/site/printing"
)

var testSites = printing.Sites()

func TestCommandFlags(t *testing.T) {
	var o options
	cmd := &cobra.Command{}
	o.bindFlags(cmd, testSites[0].Name)
	want := collection.Inputs{Interactive: true, Site: testSites[0].Name, Level: "INFO", Save: true, Process: true, Combine: true, Threshold: 5, DPI: 800, Quality: 95}
	if !reflect.DeepEqual(o.Inputs, want) {
		t.Fatalf("defaults = %+v, want %+v", o, want)
	}

	err := cmd.ParseFlags([]string{
		"-d", "orders", "-b", "firefox", "--binary-location", "/bin/firefox", "--site", "other",
		"--no-auto-save", "--auto-save-threshold", "10", "--allowsleep", "--no-image-post-processing",
		"--max-dpi", "300", "--jpeg-quality", "100", "--no-combine-orders", "--log-level", "DEBUG", "--write-debug-logs",
	})
	if err != nil {
		t.Fatal(err)
	}
	want = collection.Inputs{
		Interactive: true, Directory: "orders", Browser: "firefox", Binary: "/bin/firefox", Site: "other",
		Threshold: 10, AllowSleep: true, DPI: 300, Quality: 100, Level: "DEBUG", Debug: true,
	}
	if !reflect.DeepEqual(o.Inputs, want) {
		t.Fatalf("options = %+v, want %+v", o, want)
	}
}

func TestLastToggleWins(t *testing.T) {
	var o options
	cmd := &cobra.Command{}
	o.bindFlags(cmd, testSites[0].Name)
	err := cmd.ParseFlags([]string{
		"--no-auto-save", "--auto-save", "--allowsleep", "--disallow-sleep",
		"--image-post-processing=false", "--no-image-post-processing=false", "--combine-orders", "--no-combine-orders",
	})
	if err != nil {
		t.Fatal(err)
	}
	if !o.Save || o.AllowSleep || !o.Process || o.Combine {
		t.Fatalf("unexpected options: %+v", o)
	}
}

func TestInvalidArguments(t *testing.T) {
	for _, arg := range []string{"--unknown", "--max-dpi=abc", "--no-auto-save=invalid", "--mode=invalid", "--split-size=0", "--split-size=613", "--splits=", "--splits=1,0", "--splits=613,7", "--splits=1,x"} {
		cmd := newCommand(prompt{sites: testSites})
		cmd.SetArgs([]string{arg})
		if err := cmd.Execute(); err == nil {
			t.Errorf("expected error for %q", arg)
		}
	}
}

func TestSafariFlags(t *testing.T) {
	cmd := newCommand(prompt{sites: testSites})
	cmd.SetArgs([]string{"--browser", "safari", "--binary-location", os.Args[0], "--non-interactive", "--no-auto-save", "cards.xml"})
	want := "unknown browser"
	if runtime.GOOS == "darwin" {
		want = "omit --binary-location"
	}
	if err := cmd.Execute(); err == nil || !strings.Contains(err.Error(), want) {
		t.Fatalf("expected %q, got %v", want, err)
	}
}

func TestSafariGuestOnly(t *testing.T) {
	p := prompt{ctx: t.Context(), sites: testSites}
	o := collection.Inputs{Browser: "Safari", Site: "PrinterStudio", Save: true}
	if err := p.Configure(&o, collection.Missing{Save: true}); err != nil || o.Save || o.Mode != fulfillment.New {
		t.Fatalf("expected a guest project, got %+v, %v", o, err)
	}
	o.Save = true
	if err := p.Configure(&o, collection.Missing{}); err == nil {
		t.Fatal("accepted Safari auto-save on PrinterStudio")
	}
	o.Save, o.Mode = false, fulfillment.Append
	if err := p.Configure(&o, collection.Missing{}); err == nil {
		t.Fatal("accepted Safari append on PrinterStudio")
	}
}

func TestMissingOrderFile(t *testing.T) {
	cmd := newCommand(prompt{sites: testSites})
	cmd.SetArgs([]string{"--non-interactive", "--no-auto-save", "--allowsleep", filepath.Join(t.TempDir(), "missing.xml")})
	if err := cmd.Execute(); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("expected missing file error, got %v", err)
	}
}

func TestStartupQuestions(t *testing.T) {
	for _, tc := range []struct {
		args []string
		want int
	}{
		{nil, 4},
		{[]string{"--max-dpi", "600", "cards.xml"}, 4},
		{[]string{"-i", "-b", "chrome", "--site", testSites[0].Name}, 2},
		{[]string{"--no-auto-save", "--image-post-processing=false"}, 2},
		{[]string{"--interactive", "--auto-save", "--no-image-post-processing", "--browser", "chrome", "--site", testSites[0].Name}, 0},
	} {
		var o options
		cmd := &cobra.Command{}
		o.bindFlags(cmd, testSites[0].Name)
		if err := cmd.ParseFlags(tc.args); err != nil {
			t.Fatal(err)
		}
		if got := len(startupQuestions(&o.Inputs, missing(cmd.Flags().Changed), testSites)); !o.Interactive || got != tc.want {
			t.Errorf("%v: got %d questions, want %d in interactive mode", tc.args, got, tc.want)
		}
	}
}

func TestConflictingArguments(t *testing.T) {
	for _, tc := range []struct {
		args []string
		want string
	}{
		{[]string{"--non-interactive", "--no-auto-save", "--mode", "append", "cards.xml"}, "--mode new"},
		{[]string{"--non-interactive", "--no-auto-save", "--mode", "continue", "cards.xml"}, "--mode new"},
		{[]string{"--split-size", "10", "--splits", "10,10"}, "split-size splits"},
		{[]string{"-i", "--non-interactive"}, "interactive non-interactive"},
		{[]string{"--non-interactive", "--no-auto-save"}, "--directory"},
		{[]string{"--non-interactive", "cards.xml"}, "--no-auto-save"},
		{[]string{"--non-interactive", "--no-auto-save", "-d", t.TempDir()}, "no XML files"},
	} {
		cmd := newCommand(prompt{sites: testSites})
		cmd.SetArgs(tc.args)
		if err := cmd.Execute(); err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Errorf("%v: expected error containing %q, got %v", tc.args, tc.want, err)
		}
	}
}

func TestProjectSplits(t *testing.T) {
	makeOrder := func(n int) order.Order {
		return order.Order{Cards: make([]order.Card, n)}
	}
	foil := makeOrder(5)
	foil.Foil = true
	for _, tc := range []struct {
		name    string
		args    []string
		orders  []order.Order
		want    []int
		wantErr string
	}{
		{"limit per group", []string{"--split-size", "3"}, []order.Order{makeOrder(7), foil}, []int{3, 3, 1, 3, 2}, ""},
		{"explicit maximum", []string{"--split-size", "612"}, []order.Order{makeOrder(1000)}, []int{612, 388}, ""},
		{"exact combined", []string{"--splits", "300, 320"}, []order.Order{makeOrder(310), makeOrder(310)}, []int{300, 320}, ""},
		{"small order", []string{"--splits", "3,2"}, []order.Order{foil}, []int{3, 2}, ""},
		{"short", []string{"--splits", "1,2"}, []order.Order{foil}, nil, "sum to 5"},
		{"long", []string{"--splits", "3,3"}, []order.Order{foil}, nil, "sum to 5"},
		{"incompatible", []string{"--splits", "5,5"}, []order.Order{makeOrder(5), foil}, nil, "one order group"},
		{"separate", []string{"--no-combine-orders", "--splits", "5,5"}, []order.Order{foil, foil}, nil, "one order group"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var o options
			cmd := &cobra.Command{}
			o.bindFlags(cmd, testSites[0].Name)
			if err := cmd.ParseFlags(tc.args); err != nil {
				t.Fatal(err)
			}
			projects, err := planning.Plan(tc.orders, o.Planning(), nil)
			if tc.wantErr != "" {
				if err == nil || !strings.Contains(err.Error(), tc.wantErr) {
					t.Fatalf("expected %q, got %v", tc.wantErr, err)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			var sizes []int
			for _, project := range projects {
				sizes = append(sizes, len(project.Cards))
			}
			if !slices.Equal(sizes, tc.want) {
				t.Fatalf("got %v, want %v", sizes, tc.want)
			}
		})
	}
}

func TestProjectMode(t *testing.T) {
	for name, want := range map[string]fulfillment.Mode{"new": fulfillment.New, "append": fulfillment.Append, "continue": fulfillment.Continue} {
		t.Run(name, func(t *testing.T) {
			var o options
			cmd := &cobra.Command{}
			o.bindFlags(cmd, testSites[0].Name)
			if err := cmd.ParseFlags([]string{"--mode", name}); err != nil {
				t.Fatal(err)
			}
			c := collection.Collector{Inputs: o.Inputs}
			for i := 0; i < 2; i++ {
				got, err := c.ResolveMode()
				if err != nil || got != want {
					t.Fatalf("got %v, %v", got, err)
				}
			}
		})
	}
}
