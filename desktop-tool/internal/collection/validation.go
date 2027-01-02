package collection

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"mpc-autofill/internal/browser"
	"mpc-autofill/internal/fulfillment"
)

func (o *Inputs) validate(files []string) error {
	if !o.Interactive {
		if len(files) == 0 && o.Directory == "" {
			return errors.New("--non-interactive requires XML files or --directory")
		}
		if o.Mode != "" && o.Mode != fulfillment.New {
			return errors.New("--non-interactive only supports --mode new because existing projects require browser sign-in")
		}
		if o.Save {
			return errors.New("--non-interactive requires --no-auto-save because saving requires browser sign-in")
		}
	}

	if o.Threshold < 1 || o.DPI < 100 || o.DPI > 1200 || o.Quality < 1 || o.Quality > 100 {
		return fmt.Errorf("invalid save threshold, DPI or JPEG quality, see --help")
	}
	o.Browser = strings.ToLower(o.Browser)
	if (o.Interactive || o.Browser != "") && !slices.Contains(browser.Browsers, o.Browser) {
		return fmt.Errorf("unknown browser %q", o.Browser)
	}
	if o.Browser == "safari" && o.Binary != "" {
		return errors.New("Safari uses the system safaridriver, omit --binary-location")
	}
	if o.Binary != "" {
		info, err := os.Stat(o.Binary)
		if err != nil || !info.Mode().IsRegular() {
			return fmt.Errorf("Binary location was specified but is not a file (or it doesn't exist): %s", o.Binary)
		}
		o.Binary, err = filepath.Abs(o.Binary)
		if err != nil {
			return err
		}
	}
	return nil
}
