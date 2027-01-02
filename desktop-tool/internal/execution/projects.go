package execution

import (
	"context"
	"time"

	"mpc-autofill/internal/fulfillment"
	"mpc-autofill/internal/logging"
	"mpc-autofill/internal/planning"
	"mpc-autofill/internal/terminal"
)

func (e *Execution) execute(ctx context.Context, siteName string, projects []planning.PlannedProject, driver fulfillment.SiteDriver, quiet bool) ([]fulfillment.Result, error) {
	var results []fulfillment.Result
	c := e.Collector
	for i, plan := range projects {
		if err := ctx.Err(); err != nil {
			return results, err
		}
		logging.Info.Printf("Auto-filling project %d of %d.", i+1, len(projects))
		mode, err := c.ResolveMode()
		if err != nil {
			return results, err
		}
		start := time.Now()
		e.progress.Start()
		logging.Info.Printf("Auto-filling %s", plan.Name)
		logging.Info.Println("  " + plan.Overview())
		result, err := driver.Fulfill(ctx, fulfillment.Request{Project: plan, Mode: mode}, e.progress)
		if result != nil {
			results = append(results, *result)
			if !quiet {
				e.progress.PrintResult(*result)
			}
		}
		if err != nil {
			return results, err
		}
		e.progress.Finish()
		logging.Info.Println(terminal.ElapsedTime(time.Since(start)))
		if c.Interactive && i+1 < len(projects) {
			if err := c.Prompts.Pause(c.Save); err != nil {
				return results, err
			}
		}
	}
	logging.Info.Printf("\nPlease review your project and ensure everything has been uploaded correctly before finalising with\n%s. If any images failed to download, links to download them will have been printed\nabove. If you need to make any changes to your order, you can do so by adding it to your Saved Projects\nand editing in your normal browser.\n", siteName)

	if c.Interactive {
		return results, c.Prompts.Finish()
	}
	return results, nil
}
