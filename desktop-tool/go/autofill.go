package main

import (
	"bufio"
	"context"
	"flag"
	"fmt"
	"io"
	"log"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"

	"mpcautofill/src"
)

type options struct {
	directory, browser, binary, site, level   string
	save, allowSleep, process, combine, debug bool
	threshold, dpi, quality                   int
}

func toggle(positive, negative, help string, dest *bool, initial bool) {
	flag.BoolVar(dest, positive, initial, help)
	flag.BoolFunc(negative, "Disable "+help, func(value string) error {
		v, err := strconv.ParseBool(value)
		*dest = !v
		return err
	})
}

func parseOptions() options {
	var o options
	flag.StringVar(&o.directory, "directory", "", "Folder containing XML orders (defaults to executable directory)")
	flag.StringVar(&o.directory, "d", "", "Alias for --directory")
	flag.StringVar(&o.browser, "browser", "", "Sign-in browser (chrome, brave, edge)")
	flag.StringVar(&o.browser, "b", "", "Alias for --browser")
	flag.StringVar(&o.binary, "binary-location", "", "Path to the browser executable")
	flag.StringVar(&o.site, "site", src.Sites[0].Name, "MakePlayingCards, PrinterStudio, PrinterStudioUK, PrinterStudioDE, PrinterStudioES or PrinterStudioFR")
	toggle("auto-save", "no-auto-save", "automatic account saves", &o.save, true)
	flag.IntVar(&o.threshold, "auto-save-threshold", 5, "Number of changed images between saves")
	toggle("allowsleep", "disallow-sleep", "system sleep during processing", &o.allowSleep, false)
	toggle("image-post-processing", "no-image-post-processing", "CDN image optimisation", &o.process, true)
	flag.IntVar(&o.dpi, "max-dpi", 800, "Maximum CDN DPI (100-1200)")
	flag.IntVar(&o.quality, "jpeg-quality", 95, "CDN JPEG quality (1-100)")
	toggle("combine-orders", "no-combine-orders", "combining compatible orders", &o.combine, true)
	flag.StringVar(&o.level, "log-level", "INFO", "Console log level")
	flag.BoolVar(&o.debug, "write-debug-logs", false, "Write autofill_log.txt")
	flag.Parse()
	if o.browser == "" {
		o.browser = src.DefaultBrowser()
	}
	if o.directory == "" {
		path, err := os.Executable()
		if err == nil {
			o.directory = filepath.Dir(path)
		} else {
			o.directory = "."
		}
	}
	return o
}

type prompt struct {
	ctx context.Context
	*bufio.Scanner
}

func (p prompt) ask(message, initial string) (string, error) {
	fmt.Printf("%s [%s] ", message, initial)
	scanned := make(chan bool, 1)
	go func() { scanned <- p.Scan() }()
	select {
	case <-p.ctx.Done():
		return "", p.ctx.Err()
	case ok := <-scanned:
		if !ok {
			if err := p.Err(); err != nil {
				return "", err
			}
			return "", io.EOF
		}
	}
	value := strings.TrimSpace(p.Text())
	if value == "" {
		value = initial
	}
	return value, nil
}

func (p prompt) configure(o *options) error {
	var err error
	o.browser, err = p.ask("Browser for sign-in (chrome, brave, edge)", o.browser)
	if err != nil {
		return err
	}
	o.site, err = p.ask("Printing site (MakePlayingCards, PrinterStudio, PrinterStudioUK/DE/ES/FR)", o.site)
	if err != nil {
		return err
	}
	for _, q := range []struct {
		message string
		dest    *bool
	}{
		{"Save automatically to your account?", &o.save},
		{"Optimise CDN downloads at 800 DPI and JPEG quality 95?", &o.process},
	} {
		answer, err := p.ask(q.message+" (y/n)", "y")
		if err != nil {
			return err
		}
		switch strings.ToLower(answer) {
		case "y", "yes", "true":
			*q.dest = true
		case "n", "no", "false":
			*q.dest = false
		default:
			return fmt.Errorf("expected yes or no")
		}
	}
	return nil
}

func (p prompt) paths(dir string) ([]string, error) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	var paths []string
	for _, entry := range entries {
		if !entry.IsDir() && strings.EqualFold(filepath.Ext(entry.Name()), ".xml") {
			paths = append(paths, filepath.Join(dir, entry.Name()))
		}
	}
	if len(paths) == 0 {
		return nil, fmt.Errorf("no XML files found in %s", dir)
	}
	if len(paths) == 1 {
		return paths, nil
	}
	for i, path := range paths {
		fmt.Printf("%d. %s\n", i+1, filepath.Base(path))
	}
	selection, err := p.ask("Select XML files by number, separated by commas", "all")
	if err != nil {
		return nil, err
	}
	if selection == "all" {
		return paths, nil
	}
	var result []string
	seen := map[int]bool{}
	for _, part := range strings.Split(selection, ",") {
		i, err := strconv.Atoi(strings.TrimSpace(part))
		if err != nil || i < 1 || i > len(paths) || seen[i] {
			return nil, fmt.Errorf("invalid selection %q", part)
		}
		result = append(result, paths[i-1])
		seen[i] = true
	}
	return result, nil
}

func (p prompt) sizes(total int) ([]int, error) {
	for {
		input, err := p.ask(fmt.Sprintf("Split %d cards into projects of up to %d. Enter comma-separated sizes", total, src.ProjectMaxSize), "automatic")
		if err != nil {
			return nil, err
		}
		var sizes []int
		if input == "automatic" {
			for left := total; left > 0; left -= src.ProjectMaxSize {
				sizes = append(sizes, min(left, src.ProjectMaxSize))
			}
			return sizes, nil
		}
		sum := 0
		for _, raw := range strings.Split(input, ",") {
			n, err := strconv.Atoi(strings.TrimSpace(raw))
			if err != nil || n < 1 || n > src.ProjectMaxSize {
				sum = -1
				break
			}
			sizes = append(sizes, n)
			sum += n
		}
		if sum == total {
			return sizes, nil
		}
		fmt.Println("Invalid sizes. Try again.")
	}
}

func run(ctx context.Context, p prompt, o options) error {
	if flag.NArg() != 0 {
		return fmt.Errorf("unexpected argument %q", flag.Arg(0))
	}
	if len(os.Args) == 1 {
		if err := p.configure(&o); err != nil {
			return err
		}
	}
	if o.threshold < 1 || o.dpi < 100 || o.dpi > 1200 || o.quality < 1 || o.quality > 100 {
		return fmt.Errorf("invalid save threshold, DPI or JPEG quality, see --help")
	}
	o.browser = strings.ToLower(o.browser)
	if o.browser != "chrome" && o.browser != "edge" && o.browser != "brave" {
		return fmt.Errorf("unknown browser %q", o.browser)
	}
	if o.binary != "" {
		info, err := os.Stat(o.binary)
		if err != nil || !info.Mode().IsRegular() {
			return fmt.Errorf("invalid browser path %q", o.binary)
		}
		o.binary, err = filepath.Abs(o.binary)
		if err != nil {
			return err
		}
	}
	var site src.TargetSite
	for _, candidate := range src.Sites {
		if strings.EqualFold(candidate.Name, o.site) {
			site = candidate
		}
	}
	if site.Name == "" {
		return fmt.Errorf("unknown site %q", o.site)
	}
	paths, err := p.paths(o.directory)
	if err != nil {
		return err
	}
	closeLog, err := src.ConfigureLogs(o.directory, o.level, o.debug)
	if err != nil {
		return err
	}
	defer closeLog()
	var orders []src.CardOrder
	for _, path := range paths {
		order, err := src.ReadOrder(path, site)
		if err != nil {
			return fmt.Errorf("%s: %w", path, err)
		}
		orders = append(orders, order)
	}
	orders, err = src.AggregateAndSplitOrders(orders, o.combine, p.sizes)
	if err != nil {
		return err
	}
	if !o.allowSleep {
		release := src.KeepAwake()
		defer release()
	}
	driver := src.NewDriver(ctx, site)
	defer driver.Close()
	driver.BrowserName = o.browser
	driver.Binary = o.binary
	driver.CDN.Directory = o.directory
	if o.process {
		driver.CDN.DPI = o.dpi
		driver.CDN.Quality = o.quality
	}
	if o.save {
		driver.SaveThreshold = o.threshold
	}
	for i, order := range orders {
		fmt.Printf("Project %d/%d — %s, %d cards, %s, foil %t\n", i+1, len(orders), order.Name, order.Quantity, order.Stock, order.Foil)
		method, err := p.ask("1. New project  2. Append to saved project  3. Continue saved project", "1")
		if err != nil {
			return err
		}
		choice, err := strconv.Atoi(method)
		if err != nil || choice < 1 || choice > 3 {
			return fmt.Errorf("invalid project choice")
		}
		if err = driver.ExecuteOrder(order, src.Method(choice)); err != nil {
			return err
		}
		if i+1 < len(orders) {
			if _, err = p.ask("Review your project before continuing. Press Enter to continue", ""); err != nil {
				return err
			}
		}
	}
	fmt.Println("Tip jar: https://www.buymeacoffee.com/chilli.axe")
	_, err = p.ask("Press Enter to exit", "")
	if err == io.EOF {
		return nil
	}
	return err
}

func main() {
	fmt.Println("MPC Autofill")
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	p := prompt{ctx, bufio.NewScanner(os.Stdin)}
	err := run(ctx, p, parseOptions())
	if err != nil {
		log.Print(err)
		if len(os.Args) == 1 && ctx.Err() == nil {
			p.ask("Press Enter to exit", "")
		}
		os.Exit(1)
	}
}
