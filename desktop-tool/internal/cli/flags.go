package cli

import (
	"errors"
	"fmt"
	"runtime"
	"strconv"
	"strings"

	"github.com/spf13/cobra"
	"mpc-autofill/internal/browser"
	"mpc-autofill/internal/collection"
	"mpc-autofill/internal/fulfillment"
	"mpc-autofill/internal/planning"
)

type options struct {
	collection.Inputs
	JSONOutput bool
}

func missing(changed func(string) bool) collection.Missing {
	return collection.Missing{
		Browser: !changed("browser"),
		Site:    !changed("site"),
		Save:    !changed("auto-save") && !changed("no-auto-save"),
		Process: !changed("image-post-processing") && !changed("no-image-post-processing"),
	}
}

func (o *options) bindFlags(cmd *cobra.Command, defaultSite string) {
	flags := cmd.Flags()
	negativeBool := func(dest *bool, name, help string) {
		flags.BoolFunc(name, help, func(value string) error {
			v, err := strconv.ParseBool(value)
			*dest = !v
			return err
		})
	}

	flags.BoolVar(&o.JSONOutput, "json", false, "Write one JSON document with project results to stdout.")
	flags.BoolVarP(&o.Interactive, "interactive", "i", true, "Prompt for options that were not supplied.")
	negativeBool(&o.Interactive, "non-interactive", "Create new projects without prompts or opening a browser. Requires --no-auto-save and XML files or --directory.")
	cmd.MarkFlagsMutuallyExclusive("interactive", "non-interactive")
	flags.StringVarP(&o.Directory, "directory", "d", "", "Include all order XML files in this directory in addition to any named files.")
	browserHelp := "Browser to use for sign-in and saved projects (" + strings.Join(browser.Browsers, ", ") + ")."
	if runtime.GOOS == "darwin" {
		browserHelp += " For Safari sign-in, run 'safaridriver --enable' once and quit Safari before starting."
	}
	flags.StringVarP(&o.Browser, "browser", "b", "", browserHelp)
	flags.StringVar(&o.Binary, "binary-location", "", "Path to the browser executable if it cannot be located automatically.")
	flags.StringVar(&o.Site, "site", defaultSite, "Card printing site to fill the order on.")
	flags.BoolVar(&o.Save, "auto-save", true, "Save the project after each batch of cards.")
	negativeBool(&o.Save, "no-auto-save", "Disable automatic saving.")
	flags.IntVar(&o.Threshold, "auto-save-threshold", 5, "Number of cards to upload between saves.")
	flags.BoolVar(&o.AllowSleep, "allowsleep", false, "Allow the system to sleep during execution.")
	negativeBool(&o.AllowSleep, "disallow-sleep", "Keep the system awake during execution.")
	flags.BoolVar(&o.Process, "image-post-processing", true, "Download optimised images from the MPC Autofill CDN.")
	negativeBool(&o.Process, "no-image-post-processing", "Download originals verified against Google Drive checksums.")
	flags.IntVar(&o.DPI, "max-dpi", 800, "Maximum image resolution in DPI (100–1200).")
	flags.IntVar(&o.Quality, "jpeg-quality", 95, "JPEG quality for CDN downloads (1–100). Use 100 to preserve the source format where possible.")
	flags.BoolVar(&o.Combine, "combine-orders", true, "Combine compatible orders where possible.")
	negativeBool(&o.Combine, "no-combine-orders", "Keep orders separate.")
	flags.Func("mode", "Use the same `mode` for all projects (new, append, continue).", func(value string) error {
		o.Mode = fulfillment.Mode(strings.ToLower(value))
		switch o.Mode {
		case fulfillment.New, fulfillment.Append, fulfillment.Continue:
			return nil
		default:
			return errors.New("expected new, append or continue")
		}
	})
	flags.Func("split-size", fmt.Sprintf("Limit each project to this many `cards` (1–%d).", planning.MaxProjectSize), func(value string) error {
		var err error
		o.SplitSize, err = parseSize(value)
		return err
	})
	flags.Func("splits", "Use exact comma-separated project `sizes` for a single group.", func(value string) error {
		var err error
		o.Splits, err = parseSizes(value)
		return err
	})
	cmd.MarkFlagsMutuallyExclusive("split-size", "splits")
	flags.StringVar(&o.Level, "log-level", "INFO", "Log level for standard error.")
	flags.BoolVar(&o.Debug, "write-debug-logs", false, "Write debug logs to autofill_log.txt.")
}

func parseSize(value string) (int, error) {
	n, err := strconv.Atoi(strings.TrimSpace(value))
	if err != nil || n < 1 || n > planning.MaxProjectSize {
		return 0, fmt.Errorf("project sizes must be integers between 1 and %d", planning.MaxProjectSize)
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
