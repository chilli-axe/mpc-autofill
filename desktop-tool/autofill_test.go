package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/spf13/cobra"
	"mpc-autofill/src"
)

func TestCommandFlags(t *testing.T) {
	var o options
	cmd := &cobra.Command{}
	o.bindFlags(cmd)
	want := options{interactive: true, site: src.Sites[0].Name, level: "INFO", save: true, process: true, combine: true, threshold: 5, dpi: 800, quality: 95}
	if !reflect.DeepEqual(o, want) {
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
	want = options{
		interactive: true, directory: "orders", browser: "firefox", binary: "/bin/firefox", site: "other",
		threshold: 10, allowSleep: true, dpi: 300, quality: 100, level: "DEBUG", debug: true,
	}
	if !reflect.DeepEqual(o, want) {
		t.Fatalf("options = %+v, want %+v", o, want)
	}
}

func TestLastToggleWins(t *testing.T) {
	var o options
	cmd := &cobra.Command{}
	o.bindFlags(cmd)
	err := cmd.ParseFlags([]string{
		"--no-auto-save", "--auto-save", "--allowsleep", "--disallow-sleep",
		"--image-post-processing=false", "--no-image-post-processing=false", "--combine-orders", "--no-combine-orders",
	})
	if err != nil {
		t.Fatal(err)
	}
	if !o.save || o.allowSleep || !o.process || o.combine {
		t.Fatalf("unexpected options: %+v", o)
	}
}

func TestInvalidArguments(t *testing.T) {
	for _, arg := range []string{"--unknown", "--max-dpi=abc", "--no-auto-save=invalid", "--mode=invalid", "--split-size=0", "--split-size=613", "--splits=", "--splits=1,0", "--splits=613,7", "--splits=1,x"} {
		cmd := newCommand(prompt{})
		cmd.SetArgs([]string{arg})
		if err := cmd.Execute(); err == nil {
			t.Errorf("expected error for %q", arg)
		}
	}
}

func TestOrderPaths(t *testing.T) {
	cwd, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Chdir(t.TempDir()); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := os.Chdir(cwd); err != nil {
			t.Fatal(err)
		}
	})
	if err := os.Mkdir("orders", 0700); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"deck.xml", "notes.txt", "orders/a.xml", "orders/b.XML", "orders/c.xml", "orders/notes.txt"} {
		if err := os.WriteFile(name, nil, 0600); err != nil {
			t.Fatal(err)
		}
	}
	a := filepath.Join("orders", "a.xml")
	b := filepath.Join("orders", "b.XML")
	c := filepath.Join("orders", "c.xml")
	for _, tc := range []struct {
		name, directory string
		files, want     []string
	}{
		{"current directory", "", nil, []string{"deck.xml"}},
		{"files only", "", []string{c, a}, []string{c, a}},
		{"directory only", "orders", nil, []string{a, b, c}},
		{"both", "orders", []string{"orders/c.xml", "deck.xml"}, []string{"orders/c.xml", "deck.xml", a, b}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, err := (prompt{}).paths(tc.directory, tc.files)
			if err != nil {
				t.Fatal(err)
			}
			if !slices.Equal(got, tc.want) {
				t.Fatalf("got %v, want %v", got, tc.want)
			}
		})
	}
}

func TestMissingOrderFile(t *testing.T) {
	cmd := newCommand(prompt{})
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
		{[]string{"-i", "-b", "chrome", "--site", src.Sites[0].Name}, 2},
		{[]string{"--no-auto-save", "--image-post-processing=false"}, 2},
		{[]string{"--interactive", "--auto-save", "--no-image-post-processing", "--browser", "chrome", "--site", src.Sites[0].Name}, 0},
	} {
		var o options
		cmd := &cobra.Command{}
		o.bindFlags(cmd)
		if err := cmd.ParseFlags(tc.args); err != nil {
			t.Fatal(err)
		}
		if got := len(o.startupQuestions(cmd.Flags().Changed)); !o.interactive || got != tc.want {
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
		cmd := newCommand(prompt{})
		cmd.SetArgs(tc.args)
		if err := cmd.Execute(); err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Errorf("%v: expected error containing %q, got %v", tc.args, tc.want, err)
		}
	}
}

func TestNonInteractiveProjects(t *testing.T) {
	order := src.CardOrder{Details: src.Details{Quantity: 1000}, Fronts: make([]src.CardImage, 1000), Backs: make([]src.CardImage, 1000)}
	o := options{combine: true}
	projects, err := o.projects(prompt{}, []src.CardOrder{order})
	if err != nil {
		t.Fatal(err)
	}
	var sizes []int
	err = o.executeProjects(prompt{}, projects, func(project src.CardOrder, method src.Method) error {
		if method != src.NewProject {
			t.Fatalf("unexpected method %v", method)
		}
		sizes = append(sizes, project.Quantity)
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(sizes, []int{612, 388}) {
		t.Fatalf("unexpected sizes %v", sizes)
	}
}

func TestReviewReminder(t *testing.T) {
	var output strings.Builder
	defer src.Info.SetOutput(src.Info.Writer())
	src.Info.SetOutput(&output)

	o := options{site: src.Sites[0].Name}
	err := o.executeProjects(prompt{}, make([]src.CardOrder, 2), func(_ src.CardOrder, _ src.Method) error {
		src.Info.Println("Project complete")
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	text := output.String()
	const reminder = "Please review your project"
	if strings.Count(text, reminder) != 1 || strings.Index(text, reminder) < strings.LastIndex(text, "Project complete") {
		t.Fatalf("expected one reminder after the last project, got %q", text)
	}
}

func TestProjectSplits(t *testing.T) {
	order := func(n int) src.CardOrder {
		return src.CardOrder{Details: src.Details{Quantity: n}, Fronts: make([]src.CardImage, n), Backs: make([]src.CardImage, n)}
	}
	foil := order(5)
	foil.Foil = true
	for _, tc := range []struct {
		name    string
		args    []string
		orders  []src.CardOrder
		want    []int
		wantErr string
	}{
		{"limit per group", []string{"--split-size", "3"}, []src.CardOrder{order(7), foil}, []int{3, 3, 1, 3, 2}, ""},
		{"explicit maximum", []string{"--split-size", "612"}, []src.CardOrder{order(1000)}, []int{612, 388}, ""},
		{"exact combined", []string{"--splits", "300, 320"}, []src.CardOrder{order(310), order(310)}, []int{300, 320}, ""},
		{"small order", []string{"--splits", "3,2"}, []src.CardOrder{foil}, []int{3, 2}, ""},
		{"short", []string{"--splits", "1,2"}, []src.CardOrder{foil}, nil, "sum to 5"},
		{"long", []string{"--splits", "3,3"}, []src.CardOrder{foil}, nil, "sum to 5"},
		{"incompatible", []string{"--splits", "5,5"}, []src.CardOrder{order(5), foil}, nil, "one order group"},
		{"separate", []string{"--no-combine-orders", "--splits", "5,5"}, []src.CardOrder{foil, foil}, nil, "one order group"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var o options
			cmd := &cobra.Command{}
			o.bindFlags(cmd)
			if err := cmd.ParseFlags(tc.args); err != nil {
				t.Fatal(err)
			}
			projects, err := o.projects(prompt{}, tc.orders)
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
				sizes = append(sizes, project.Quantity)
			}
			if !slices.Equal(sizes, tc.want) {
				t.Fatalf("got %v, want %v", sizes, tc.want)
			}
		})
	}
}

func TestProjectMode(t *testing.T) {
	for name, want := range map[string]src.Method{"new": src.NewProject, "append": src.AppendProject, "continue": src.ContinueProject} {
		t.Run(name, func(t *testing.T) {
			var o options
			cmd := &cobra.Command{}
			o.bindFlags(cmd)
			if err := cmd.ParseFlags([]string{"--mode", name}); err != nil {
				t.Fatal(err)
			}
			p := prompt{context.Background(), bufio.NewScanner(strings.NewReader("\n\n"))}
			var methods []src.Method
			err := o.executeProjects(p, make([]src.CardOrder, 2), func(_ src.CardOrder, method src.Method) error {
				methods = append(methods, method)
				return nil
			})
			if err != nil {
				t.Fatal(err)
			}
			if !slices.Equal(methods, []src.Method{want, want}) {
				t.Fatal(methods)
			}
		})
	}
}

func TestJSONInputError(t *testing.T) {
	var out strings.Builder
	cmd := newCommand(prompt{})
	cmd.SetOut(&out)
	cmd.SetArgs([]string{"--json", "--non-interactive", "--no-auto-save", "--allowsleep", "src/testdata/mangled.xml"})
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
	var result runResult
	result.add(src.ProjectResult{Name: "Deck", Mode: src.NewProject, Quantity: 612, Stock: "S30", ReviewURL: "first"})
	result.add(src.ProjectResult{Name: "Deck", Mode: src.NewProject, Quantity: 388, Stock: "S30", ReviewURL: "second", SkippedImages: 2})
	for _, runErr := range []error{nil, errors.New("review failed")} {
		var out strings.Builder
		if err := result.write(&out, runErr); err != runErr {
			t.Fatal(err)
		}
		var got runResult
		if err := json.Unmarshal([]byte(out.String()), &got); err != nil {
			t.Fatal(err)
		}
		if !slices.Equal(got.Projects, result.Projects) || (runErr == nil && got.Error != "") || (runErr != nil && got.Error != runErr.Error()) {
			t.Fatal(out.String())
		}
		for _, field := range []string{`"review_url":"first"`, `"review_url":"second"`, `"skipped_images":2`, `"mode":"new"`} {
			if !strings.Contains(out.String(), field) {
				t.Fatalf("missing %s in %s", field, out.String())
			}
		}
	}
}
