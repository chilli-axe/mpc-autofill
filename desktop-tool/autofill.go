package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/signal"
	"path/filepath"
	"slices"
	"strconv"
	"strings"

	"github.com/charmbracelet/huh"
	"github.com/spf13/cobra"
	"mpc-autofill/src"
)

type options struct {
	directory, browser, binary, site, level   string
	save, allowSleep, process, combine, debug bool
	threshold, dpi, quality                   int
	interactive, jsonOutput                   bool
	method                                    src.Method
	splitSize                                 int
	splits                                    []int
}

type runResult struct {
	Projects []src.ProjectResult `json:"projects"`
	Error    string              `json:"error,omitempty"`
}

func (r *runResult) add(project src.ProjectResult) {
	r.Projects = append(r.Projects, project)
}

func (r runResult) write(out io.Writer, runErr error) error {
	if runErr != nil {
		r.Error = runErr.Error()
	}
	if err := json.NewEncoder(out).Encode(r); err != nil {
		return errors.Join(runErr, err)
	}
	return runErr
}

func newCommand(p prompt) *cobra.Command {
	var o options
	cmd := &cobra.Command{
		Use:           "mpc-autofill [files...]",
		Short:         "Fill card printing projects from MPC Autofill order XML files.",
		SilenceErrors: true,
		SilenceUsage:  true,
		RunE: func(cmd *cobra.Command, args []string) error {
			if !o.jsonOutput {
				fmt.Fprint(cmd.ErrOrStderr(), "\n ▙▗▌▛▀▖▞▀▖ ▞▀▖   ▐     ▗▀▖▗▜▜ \n ▌▘▌▙▄▘▌   ▙▄▌▌ ▌▜▀ ▞▀▖▐  ▄▐▐ \n ▌ ▌▌  ▌ ▖ ▌ ▌▌ ▌▐ ▖▌ ▌▜▀ ▐▐▐ \n ▘ ▘▘  ▝▀  ▘ ▘▝▀▘ ▀ ▝▀ ▐  ▀▘▘▘\n")
				return run(cmd, p, o, args, nil)
			}
			result := runResult{Projects: []src.ProjectResult{}}
			err := run(cmd, p, o, args, result.add)
			return result.write(cmd.OutOrStdout(), err)
		},
	}
	o.bindFlags(cmd)
	return cmd
}

func (o *options) bindFlags(cmd *cobra.Command) {
	flags := cmd.Flags()
	negativeBool := func(dest *bool, name, help string) {
		flags.BoolFunc(name, help, func(value string) error {
			v, err := strconv.ParseBool(value)
			*dest = !v
			return err
		})
	}

	flags.BoolVar(&o.jsonOutput, "json", false, "Write one JSON document with project results to stdout.")
	flags.BoolVarP(&o.interactive, "interactive", "i", true, "Prompt for options that were not supplied.")
	negativeBool(&o.interactive, "non-interactive", "Create new projects without prompts or opening a browser. Requires --no-auto-save and XML files or --directory.")
	cmd.MarkFlagsMutuallyExclusive("interactive", "non-interactive")
	flags.StringVarP(&o.directory, "directory", "d", "", "Include all order XML files in this directory in addition to any named files.")
	flags.StringVarP(&o.browser, "browser", "b", "", "Browser to use for sign-in and saved projects ("+strings.Join(src.Browsers, ", ")+").")
	flags.StringVar(&o.binary, "binary-location", "", "Path to the browser executable if it cannot be located automatically.")
	flags.StringVar(&o.site, "site", src.Sites[0].Name, "Card printing site to fill the order on.")
	flags.BoolVar(&o.save, "auto-save", true, "Save the project after each batch of cards.")
	negativeBool(&o.save, "no-auto-save", "Disable automatic saving.")
	flags.IntVar(&o.threshold, "auto-save-threshold", 5, "Number of cards to upload between saves.")
	flags.BoolVar(&o.allowSleep, "allowsleep", false, "Allow the system to sleep during execution.")
	negativeBool(&o.allowSleep, "disallow-sleep", "Keep the system awake during execution.")
	flags.BoolVar(&o.process, "image-post-processing", true, "Download optimised images from the MPC Autofill CDN.")
	negativeBool(&o.process, "no-image-post-processing", "Download originals verified against Google Drive checksums.")
	flags.IntVar(&o.dpi, "max-dpi", 800, "Maximum image resolution in DPI (100–1200).")
	flags.IntVar(&o.quality, "jpeg-quality", 95, "JPEG quality for CDN downloads (1–100). Use 100 to preserve the source format where possible.")
	flags.BoolVar(&o.combine, "combine-orders", true, "Combine compatible orders where possible.")
	negativeBool(&o.combine, "no-combine-orders", "Keep orders separate.")
	flags.Func("mode", "Use the same `mode` for all projects (new, append, continue).", func(value string) error {
		o.method = src.Method(strings.ToLower(value))
		switch o.method {
		case src.NewProject, src.AppendProject, src.ContinueProject:
			return nil
		default:
			return errors.New("expected new, append or continue")
		}
	})
	flags.Func("split-size", fmt.Sprintf("Limit each project to this many `cards` (1–%d).", src.ProjectMaxSize), func(value string) error {
		var err error
		o.splitSize, err = parseSize(value)
		return err
	})
	flags.Func("splits", "Use exact comma-separated project `sizes` for a single group.", func(value string) error {
		var err error
		o.splits, err = parseSizes(value)
		return err
	})
	cmd.MarkFlagsMutuallyExclusive("split-size", "splits")
	flags.StringVar(&o.level, "log-level", "INFO", "Log level for standard error.")
	flags.BoolVar(&o.debug, "write-debug-logs", false, "Write debug logs to autofill_log.txt.")
}

func (o options) storageDirectory() string {
	if o.directory != "" {
		return o.directory
	}
	path, err := os.Executable()
	if err != nil {
		return "."
	}
	return filepath.Dir(path)
}

type prompt struct {
	ctx context.Context
	*bufio.Scanner
}

func (p prompt) ask(message string) (string, error) {
	fmt.Fprint(os.Stderr, message)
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

func run(cmd *cobra.Command, p prompt, o options, files []string, report func(src.ProjectResult)) error {
	if o.interactive {
		if err := p.configure(&o, cmd.Flags().Changed); err != nil {
			return err
		}
	} else {
		if len(files) == 0 && o.directory == "" {
			return errors.New("--non-interactive requires XML files or --directory")
		}
		if o.method != "" && o.method != src.NewProject {
			return errors.New("--non-interactive only supports --mode new because existing projects require browser sign-in")
		}
		if o.save {
			return errors.New("--non-interactive requires --no-auto-save because saving requires browser sign-in")
		}
	}

	if o.threshold < 1 || o.dpi < 100 || o.dpi > 1200 || o.quality < 1 || o.quality > 100 {
		return fmt.Errorf("invalid save threshold, DPI or JPEG quality, see --help")
	}
	o.browser = strings.ToLower(o.browser)
	if (o.interactive || o.browser != "") && !slices.Contains(src.Browsers, o.browser) {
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
			o.site = site.Name
		}
	}
	if site.Name == "" {
		return fmt.Errorf("unknown site %q", o.site)
	}
	paths, err := p.paths(o.directory, files)
	if err != nil {
		return err
	}
	if len(paths) == 0 {
		return errors.New("no XML files found")
	}
	storage := o.storageDirectory()
	driver := src.NewDriver(cmd.Context(), site)
	if report != nil {
		driver.Report = report
	}
	defer driver.Close()
	closeLog, err := driver.Progress.ConfigureLogs(storage, o.level, o.debug)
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
	var orders []src.CardOrder
	for _, path := range paths {
		src.Info.Printf("Parsing XML file %s...", strings.TrimSuffix(filepath.Base(path), filepath.Ext(path)))
		order, err := src.ReadOrder(path, site)
		if err != nil {
			return fmt.Errorf("%s: %w", path, err)
		}
		orders = append(orders, order)
	}
	orders, err = o.projects(p, orders)
	if err != nil {
		return err
	}
	src.Info.Printf("%d project/s are scheduled to be auto-filled. They are:", len(orders))
	for i, order := range orders {
		src.Info.Printf("%d. %s", i+1, order.Name)
		src.Info.Println("  " + order.Overview())
	}
	driver.Progress.TotalProjects = len(orders)
	driver.Progress.PauseBetweenProjects = o.interactive
	driver.SkipReview = !o.interactive
	driver.BrowserName = o.browser
	driver.Binary = o.binary
	driver.CDN.Directory = storage
	if o.process {
		driver.CDN.DPI = o.dpi
		driver.CDN.Quality = o.quality
	}
	if o.save {
		driver.SaveThreshold = o.threshold
	}
	return o.executeProjects(p, orders, driver.ExecuteOrder)
}

func (o options) projects(p prompt, orders []src.CardOrder) ([]src.CardOrder, error) {
	groups := src.AggregateOrders(orders, o.combine)
	if o.splits != nil {
		if len(groups) != 1 {
			return nil, errors.New("--splits requires exactly one order group after combining")
		}
		return groups[0].Split(o.splits)
	}
	var projects []src.CardOrder
	for _, group := range groups {
		var sizes []int
		switch {
		case o.splitSize != 0:
			sizes = projectSizes(group.Quantity, o.splitSize)
		case group.Quantity <= src.ProjectMaxSize:
			projects = append(projects, group)
			continue
		case o.interactive:
			var err error
			sizes, err = p.sizes(group.Details)
			if err != nil {
				return nil, err
			}
		default:
			sizes = projectSizes(group.Quantity, src.ProjectMaxSize)
		}
		parts, err := group.Split(sizes)
		if err != nil {
			return nil, err
		}
		projects = append(projects, parts...)
	}
	return projects, nil
}

func (o options) executeProjects(p prompt, orders []src.CardOrder, execute func(src.CardOrder, src.Method) error) error {
	for i, order := range orders {
		src.Info.Printf("Auto-filling project %d of %d.", i+1, len(orders))
		method := src.NewProject
		if o.method != "" {
			method = o.method
		} else if o.interactive {
			var err error
			method, err = p.method()
			if err != nil {
				return err
			}
		}
		if err := execute(order, method); err != nil {
			return err
		}
		if o.interactive && i+1 < len(orders) {
			if o.save {
				src.Info.Println("Please add this project to your cart before continuing.")
			}
			if _, err := p.ask("Press Enter to continue with auto-filling the next project.\n"); err != nil {
				return err
			}
		}
	}
	src.Info.Printf("\nPlease review your project and ensure everything has been uploaded correctly before finalising with\n%s. If any images failed to download, links to download them will have been printed\nabove. If you need to make any changes to your order, you can do so by adding it to your Saved Projects\nand editing in your normal browser.\n", o.site)
	if !o.interactive {
		return nil
	}
	_, err := p.ask("If this software has brought you joy and you'd like to throw a few bucks my way,\nyou can find my tip jar here: https://www.buymeacoffee.com/chilli.axe Thank you!\n\nPress Enter to exit. Your browser window will remain open.\n")
	if err == io.EOF {
		return nil
	}
	return err
}

func main() {
	if src.RunBrowserHost() {
		return
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	p := prompt{ctx, bufio.NewScanner(os.Stdin)}
	cobra.MousetrapHelpText = "" // Allow interactive launches from Windows Explorer.
	err := newCommand(p).ExecuteContext(ctx)
	if err != nil {
		if errors.Is(err, huh.ErrUserAborted) || ctx.Err() != nil {
			return
		}
		fmt.Fprintf(os.Stderr, "Error: %s\n", err)
		if len(os.Args) == 1 {
			p.ask("Press Enter to exit.")
		}
		os.Exit(1)
	}
}
