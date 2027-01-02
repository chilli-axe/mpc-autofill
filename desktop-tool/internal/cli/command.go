package cli

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"os"

	"github.com/charmbracelet/huh"
	"github.com/spf13/cobra"
	"mpc-autofill/internal/collection"
	"mpc-autofill/internal/execution"
	"mpc-autofill/internal/site"
)

func newCommand(p prompt) *cobra.Command {
	var o options
	cmd := &cobra.Command{
		Use:           "mpc-autofill [files...]",
		Short:         "Print automation software for your tabletop gaming community.",
		SilenceErrors: true,
		SilenceUsage:  true,
		RunE: func(cmd *cobra.Command, args []string) error {
			run := execution.Execution{
				Sites: p.sites,
				Collector: collection.Collector{
					Inputs:  o.Inputs,
					Missing: missing(cmd.Flags().Changed),
					Prompts: p,
				},
			}
			if !o.JSONOutput {
				fmt.Fprint(cmd.ErrOrStderr(), "\n ▙▗▌▛▀▖▞▀▖ ▞▀▖   ▐     ▗▀▖▗▜▜ \n ▌▘▌▙▄▘▌   ▙▄▌▌ ▌▜▀ ▞▀▖▐  ▄▐▐ \n ▌ ▌▌  ▌ ▖ ▌ ▌▌ ▌▐ ▖▌ ▌▜▀ ▐▐▐ \n ▘ ▘▘  ▝▀  ▘ ▘▝▀▘ ▀ ▝▀ ▐  ▀▘▘▘\n")
			}
			results, err := run.Run(cmd.Context(), args, o.JSONOutput)
			if !o.JSONOutput {
				return err
			}
			return writeJSON(cmd.OutOrStdout(), results, err)
		},
	}
	o.bindFlags(cmd, p.sites[0].Name)
	return cmd
}

func Run(ctx context.Context, sites site.Registry) error {
	p := prompt{ctx, bufio.NewScanner(os.Stdin), sites}
	cobra.MousetrapHelpText = "" // Allow interactive launches from Windows Explorer.
	err := newCommand(p).ExecuteContext(ctx)
	if err != nil {
		if errors.Is(err, huh.ErrUserAborted) || ctx.Err() != nil {
			return nil
		}
		fmt.Fprintf(os.Stderr, "Error: %s\n", err)
		if len(os.Args) == 1 {
			p.ask("Press Enter to exit.")
		}
		return err
	}
	return nil
}
