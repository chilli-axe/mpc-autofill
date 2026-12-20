package main

import (
	"bufio"
	"context"
	"slices"
	"strings"
	"testing"
)

func TestProjectSizes(t *testing.T) {
	for input, want := range map[string][]int{"\n": {612, 8}, "1,2\n300,320\n": {300, 320}} {
		p := prompt{context.Background(), bufio.NewScanner(strings.NewReader(input))}
		sizes, err := p.sizes(620)
		if err != nil || !slices.Equal(sizes, want) {
			t.Fatal(sizes, err)
		}
	}
}
