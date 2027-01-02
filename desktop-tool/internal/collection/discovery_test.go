package collection

import (
	"os"
	"path/filepath"
	"slices"
	"testing"
)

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
			got, err := Discover(tc.directory, tc.files)
			if err != nil {
				t.Fatal(err)
			}
			if !slices.Equal(got, tc.want) {
				t.Fatalf("got %v, want %v", got, tc.want)
			}
		})
	}
}
