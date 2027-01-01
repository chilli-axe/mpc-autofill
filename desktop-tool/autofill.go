package main

import (
	"bufio"
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/signal"
	"path/filepath"
	"slices"
	"strconv"
	"strings"

	"github.com/charmbracelet/huh"
	"mpc-autofill/src"
)

type options struct {
	directory, browser, binary, site, level   string
	save, allowSleep, process, combine, debug bool
	threshold, dpi, quality                   int
}

func toggle(positive, negative, help string, dest *bool, initial bool) {
	flag.BoolVar(dest, positive, initial, help)
	flag.BoolFunc(negative, help, func(value string) error {
		v, err := strconv.ParseBool(value)
		*dest = !v
		return err
	})
}

func parseOptions() options {
	var o options
	flag.StringVar(&o.directory, "directory", "", "The directory to search for order XML files.")
	flag.StringVar(&o.directory, "d", "", "Alias for --directory")
	flag.StringVar(&o.browser, "browser", "", "The web browser to use for sign-in and saved projects ("+strings.Join(src.Browsers, ", ")+").")
	flag.StringVar(&o.browser, "b", "", "Alias for --browser")
	flag.StringVar(&o.binary, "binary-location", "", "The file path to your browser's binary (executable). You only need to specify this if you have installed your browser of choice but the tool is unable to locate it at startup. This is most likely to occur if using the Brave browser.")
	flag.StringVar(&o.site, "site", src.Sites[0].Name, "The card printing site into which your order should be auto-filled.")
	toggle("auto-save", "no-auto-save", "If this flag is passed, the tool will automatically save your project to your account after processing each batch of cards.", &o.save, true)
	flag.IntVar(&o.threshold, "auto-save-threshold", 5, "Controls how often the project should be saved in terms of the number of cards uploaded.")
	toggle("allowsleep", "disallow-sleep", "Controls whether the system is allowed to fall asleep during execution.", &o.allowSleep, false)
	toggle("image-post-processing", "no-image-post-processing", "Download optimised images from the MPC Autofill CDN. Disable to download originals verified against Google Drive checksums.", &o.process, true)
	flag.IntVar(&o.dpi, "max-dpi", 800, "Images above this DPI will be downscaled to it before being uploaded to the targeted site.")
	flag.IntVar(&o.quality, "jpeg-quality", 95, "JPEG quality for CDN downloads. Use 100 to preserve the source format where possible.")
	toggle("combine-orders", "no-combine-orders", "If True, compatible orders will be combined into a single order where possible.", &o.combine, true)
	flag.StringVar(&o.level, "log-level", "INFO", "Controls the level of logs written to standard output.")
	flag.BoolVar(&o.debug, "write-debug-logs", false, "If True, debug logs about the tool's actions will be logged to autofill_log.txt in the tool's directory.")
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

func (p prompt) ask(message string) (string, error) {
	fmt.Print(message)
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
	return strings.TrimSpace(p.Text()), nil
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
	if !slices.Contains(src.Browsers, o.browser) {
		return fmt.Errorf("unknown browser %q", o.browser)
	}
	if o.binary != "" {
		info, err := os.Stat(o.binary)
		if err != nil || !info.Mode().IsRegular() {
			return fmt.Errorf("Binary location was specified but is not a file (or it doesn't exist): %s", o.binary)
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
	if st, err := os.Stat(o.directory); err != nil || !st.IsDir() {
		return fmt.Errorf("Working directory was specified but is not a directory (or it doesn't exist): %s", o.directory)
	}
	driver := src.NewDriver(ctx, site)
	defer driver.Close()
	closeLog, err := driver.Progress.ConfigureLogs(o.directory, o.level, o.debug)
	if err != nil {
		return err
	}
	defer closeLog()
	src.Info.Println("MPC Autofill desktop tool has successfully initialised!")
	if !o.allowSleep {
		release := src.KeepAwake()
		defer release()
	}
	if o.process {
		src.Info.Printf("Downloading images from the MPC Autofill CDN at up to %d DPI and JPEG quality %d.", o.dpi, o.quality)
	}
	paths, err := p.paths(o.directory)
	if err != nil {
		return err
	}
	if len(paths) == 0 {
		p.ask("No XML files found in this directory. Press enter to exit.")
		return nil
	}
	var orders []src.CardOrder
	for _, path := range paths {
		src.Info.Printf("Parsing XML file %s...", strings.TrimSuffix(filepath.Base(path), filepath.Ext(path)))
		order, err := src.ReadOrder(path, site)
		if err != nil {
			p.ask(fmt.Sprintf("There was a problem with your order file:\n\n%s\n\nPress Enter to exit.", err))
			return nil
		}
		orders = append(orders, order)
	}
	orders, err = src.AggregateAndSplitOrders(orders, o.combine, p.sizes)
	if err != nil {
		return err
	}
	src.Info.Printf("%d project/s are scheduled to be auto-filled. They are:", len(orders))
	for i, order := range orders {
		src.Info.Printf("%d. %s", i+1, order.Name)
		src.Info.Println("  " + order.Overview())
	}
	driver.Progress.TotalProjects = len(orders)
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
		src.Info.Printf("Auto-filling project %d of %d.", i+1, len(orders))
		method, err := p.method()
		if err != nil {
			return err
		}

		if err = driver.ExecuteOrder(order, method); err != nil {
			return err
		}
		if i+1 < len(orders) {
			if o.save {
				src.Info.Println("Please add this project to your cart before continuing.")
			}
			if _, err = p.ask("Press Enter to continue with auto-filling the next project.\n"); err != nil {
				return err
			}
		}
	}
	_, err = p.ask("If this software has brought you joy and you'd like to throw a few bucks my way,\nyou can find my tip jar here: https://www.buymeacoffee.com/chilli.axe Thank you!\n\nPress Enter to exit. Your browser window will remain open.\n")
	if err == io.EOF {
		return nil
	}
	return err
}

func main() {
	if src.RunBrowserHost() {
		return
	}
	fmt.Print("\n ▙▗▌▛▀▖▞▀▖ ▞▀▖   ▐     ▗▀▖▗▜▜ \n ▌▘▌▙▄▘▌   ▙▄▌▌ ▌▜▀ ▞▀▖▐  ▄▐▐ \n ▌ ▌▌  ▌ ▖ ▌ ▌▌ ▌▐ ▖▌ ▌▜▀ ▐▐▐ \n ▘ ▘▘  ▝▀  ▘ ▘▝▀▘ ▀ ▝▀ ▐  ▀▘▘▘\n")
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	p := prompt{ctx, bufio.NewScanner(os.Stdin)}
	err := run(ctx, p, parseOptions())
	if err != nil {
		if errors.Is(err, huh.ErrUserAborted) || ctx.Err() != nil {
			return
		}
		fmt.Fprintf(os.Stderr, "An uncaught exception occurred:\n%s\n\n", err)
		if len(os.Args) == 1 {
			p.ask("Press Enter to exit.")
		}
		os.Exit(1)
	}
}
