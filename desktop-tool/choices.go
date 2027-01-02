package main

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"

	"github.com/charmbracelet/huh"
	"mpc-autofill/src"
)

func (p prompt) choose(field huh.Field) error {
	return huh.NewForm(huh.NewGroup(field)).RunWithContext(p.ctx)
}

func (p prompt) configure(o *options, changed func(string) bool) error {
	groups := o.startupQuestions(changed)
	if len(groups) == 0 {
		return nil
	}
	return huh.NewForm(groups...).RunWithContext(p.ctx)
}

func (o *options) startupQuestions(changed func(string) bool) []*huh.Group {
	const hint = "\n(Press Enter if you're not sure.)"
	var groups []*huh.Group
	add := func(field huh.Field) {
		groups = append(groups, huh.NewGroup(field))
	}
	if !changed("browser") {
		o.browser = src.DefaultBrowser()
		add(huh.NewSelect[string]().
			Title("Which web browser should the tool use for sign-in?" + hint).
			Options(huh.NewOptions(src.Browsers...)...).
			Value(&o.browser))
	}
	if !changed("site") {
		var sites []string
		for _, site := range src.Sites {
			sites = append(sites, site.Name)
		}
		sort.Strings(sites)
		add(huh.NewSelect[string]().
			Title("Which site should the tool auto-fill your project into?" + hint).
			Options(huh.NewOptions(sites...)...).
			Value(&o.site))
	}
	if !changed("auto-save") && !changed("no-auto-save") {
		add(huh.NewConfirm().
			Title("Automatically save this project to your account while the tool is running?" + hint).
			Value(&o.save))
	}
	if !changed("image-post-processing") && !changed("no-image-post-processing") {
		add(huh.NewConfirm().
			Title("Download optimised images from the MPC Autofill CDN to reduce upload times?\nThe defaults are 800 DPI and JPEG quality 95." + hint).
			Value(&o.process))
	}
	return groups
}

func (p prompt) paths(dir string, files []string) ([]string, error) {
	if dir == "" && len(files) > 0 {
		return files, nil
	}
	discover := dir == ""
	if discover {
		dir = "."
	}
	absDir, err := filepath.Abs(dir)
	if err != nil {
		return nil, err
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	named := make(map[string]bool, len(files))
	for _, file := range files {
		path, err := filepath.Abs(file)
		if err != nil {
			return nil, err
		}
		named[path] = true
	}
	paths := files
	for _, entry := range entries {
		if entry.IsDir() || !strings.EqualFold(filepath.Ext(entry.Name()), ".xml") {
			continue
		}
		if !named[filepath.Join(absDir, entry.Name())] {
			paths = append(paths, filepath.Join(dir, entry.Name()))
		}
	}
	if !discover || len(paths) < 2 {
		return paths, nil
	}
	var selected []string
	field := huh.NewMultiSelect[string]().
		Title("Multiple XML files found. Please select any number of them to process.\nSelect files by pressing Space, then confirm your selection by pressing Enter.").
		Options(huh.NewOptions(paths...)...).Value(&selected).
		Validate(func(paths []string) error {
			if len(paths) == 0 {
				return errors.New("Select at least one XML file.")
			}
			return nil
		})
	err = p.choose(field)
	return selected, err
}

func (p prompt) method() (src.Method, error) {
	choice := src.NewProject
	err := p.choose(huh.NewSelect[src.Method]().
		Title("How would you like to upload this order?").
		Options(
			huh.NewOption("Create a new project (default)", src.NewProject),
			huh.NewOption("Add more cards to an existing project", src.AppendProject),
			huh.NewOption("Continue editing an existing project", src.ContinueProject),
		).Value(&choice))
	return choice, err
}

func (p prompt) sizes(details src.Details) ([]int, error) {
	total := details.Quantity
	finish := "non-foil"
	if details.Foil {
		finish = "foil"
	}
	question := fmt.Sprintf("Your project/s with cardstock %s (%s)\ncontain %d cards, which exceeds the maximum project size of %d.\nHow should the project/s be split to fit within %d cards at most?", details.Stock, finish, total, src.ProjectMaxSize, src.ProjectMaxSize)
	custom := false
	err := p.choose(huh.NewSelect[bool]().Title(question).Options(
		huh.NewOption(fmt.Sprintf("Split every %d cards", src.ProjectMaxSize), false),
		huh.NewOption("Let me specify how to split the cards", true),
	).Value(&custom))
	if err != nil {
		return nil, err
	}
	var sizes []int
	if custom {
		for {
			input, err := p.ask(fmt.Sprintf("Enter a comma-separated list of project sizes (each up to %d) that sum to %d and press Enter. ", src.ProjectMaxSize, total))
			if err != nil {
				return nil, err
			}
			sizes, err = parseSizes(input)
			sum := 0
			for _, size := range sizes {
				sum += size
			}
			if err == nil && sum == total {
				break
			}
			fmt.Fprintf(os.Stderr, "There was a problem with your proposed splits (perhaps they didn't sum to %d); please try again.\n", total)
		}
	} else {
		sizes = projectSizes(total, src.ProjectMaxSize)
	}
	descriptions := make([]string, len(sizes))
	for i, n := range sizes {
		descriptions[i] = fmt.Sprintf("Project %d: %d cards", i+1, n)
	}
	src.Info.Printf("The tool will produce %d projects! They'll be sized as follows:\n%s", len(sizes), strings.Join(descriptions, ", "))
	return sizes, nil
}

func projectSizes(total, limit int) []int {
	var sizes []int
	for left := total; left > 0; left -= limit {
		sizes = append(sizes, min(left, limit))
	}
	return sizes
}

func parseSize(value string) (int, error) {
	n, err := strconv.Atoi(strings.TrimSpace(value))
	if err != nil || n < 1 || n > src.ProjectMaxSize {
		return 0, fmt.Errorf("project sizes must be integers between 1 and %d", src.ProjectMaxSize)
	}
	return n, nil
}

func parseSizes(input string) ([]int, error) {
	var sizes []int
	for _, part := range strings.Split(input, ",") {
		n, err := parseSize(part)
		if err != nil {
			return nil, err
		}
		sizes = append(sizes, n)
	}
	return sizes, nil
}
