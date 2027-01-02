package main

import (
	"context"
	"os"
	"os/signal"

	"mpc-autofill/internal/browser"
	"mpc-autofill/internal/cli"
	"mpc-autofill/internal/site/printing"
)

func main() {
	if browser.RunBrowserHost() {
		return
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	if err := cli.Run(ctx, printing.Sites()); err != nil {
		os.Exit(1)
	}
}
