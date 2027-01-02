package execution

import (
	"context"

	"mpc-autofill/internal/collection"
	"mpc-autofill/internal/fulfillment"
	"mpc-autofill/internal/images"
	"mpc-autofill/internal/logging"
	"mpc-autofill/internal/planning"
	"mpc-autofill/internal/site"
	"mpc-autofill/internal/system"
	"mpc-autofill/internal/terminal"
)

type Execution struct {
	Sites     site.Registry
	Collector collection.Collector
	progress  *terminal.Progress
}

func (e *Execution) Run(ctx context.Context, files []string, quiet bool) ([]fulfillment.Result, error) {
	c := &e.Collector
	target, paths, err := c.Collect(files, e.Sites)
	if err != nil {
		return nil, err
	}
	storage := c.StorageDirectory()
	e.progress = terminal.NewProgress(0, 0)
	closeLog, err := e.progress.ConfigureLogs(storage, c.Level, c.Debug)
	if err != nil {
		return nil, err
	}
	defer closeLog()
	logging.Info.Println("MPC Autofill desktop tool has successfully initialised!")
	if !c.AllowSleep {
		release := system.KeepAwake()
		defer release()
	}
	if c.Process {
		logging.Info.Printf("Downloading images from the MPC Autofill CDN at up to %d DPI and JPEG quality %d.", c.DPI, c.Quality)
	}

	orders, err := collection.ReadOrders(paths)
	if err != nil {
		return nil, err
	}
	if err = target.Validate(orders); err != nil {
		return nil, err
	}
	projects, err := planning.Plan(orders, c.Planning(), c.SplitChoice())
	if err != nil {
		return nil, err
	}
	logging.Info.Printf("%d project/s are scheduled to be auto-filled. They are:", len(projects))
	for i, plan := range projects {
		logging.Info.Printf("%d. %s", i+1, plan.Name)
		logging.Info.Println("  " + plan.Overview())
	}

	e.progress.TotalProjects = len(projects)
	e.progress.PauseBetweenProjects = c.Interactive
	defer e.progress.Stop()
	downloads := images.NewQueue(ctx, c.ImageResolver(storage).Resolve)
	defer downloads.Close()
	options := c.Fulfillment()
	options.Download = downloads.Download
	driver := target.NewDriver(options)
	defer driver.Close()
	return e.execute(ctx, target.Name, projects, driver, quiet)
}
