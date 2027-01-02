package main

import (
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/spf13/cobra"
	"mpc-autofill/src"
)

func TestProjectSizes(t *testing.T) {
	for input, want := range map[string][]int{"": {612, 8}, "300, 320": {300, 320}, "1,2": nil, "613,7": nil, "0,620": nil} {
		if sizes := projectSizes(620, input); !slices.Equal(sizes, want) {
			t.Fatal(input, sizes, want)
		}
	}
}

func TestCommandFlags(t *testing.T) {
	var o options
	cmd := &cobra.Command{}
	o.bindFlags(cmd)
	want := options{interactive: true, site: src.Sites[0].Name, level: "INFO", save: true, process: true, combine: true, threshold: 5, dpi: 800, quality: 95}
	if o != want {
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
	if o != want {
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
	for _, arg := range []string{"--unknown", "--max-dpi=abc", "--no-auto-save=invalid"} {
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

func TestNonInteractiveArguments(t *testing.T) {
	for _, tc := range []struct {
		args []string
		want string
	}{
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
