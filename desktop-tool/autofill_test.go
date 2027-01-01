package main

import (
	"slices"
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
	want := options{site: src.Sites[0].Name, level: "INFO", save: true, process: true, combine: true, threshold: 5, dpi: 800, quality: 95}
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
		directory: "orders", browser: "firefox", binary: "/bin/firefox", site: "other",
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
	for _, arg := range []string{"order.xml", "--unknown", "--max-dpi=abc", "--no-auto-save=invalid"} {
		cmd := newCommand(prompt{})
		cmd.SetArgs([]string{arg})
		if err := cmd.Execute(); err == nil {
			t.Errorf("expected error for %q", arg)
		}
	}
}
