package main

import (
	"slices"
	"testing"
)

func TestProjectSizes(t *testing.T) {
	for input, want := range map[string][]int{"": {612, 8}, "300, 320": {300, 320}, "1,2": nil, "613,7": nil, "0,620": nil} {
		if sizes := projectSizes(620, input); !slices.Equal(sizes, want) {
			t.Fatal(input, sizes, want)
		}
	}
}
