package fulfillment

import "mpc-autofill/internal/project"

type Result struct {
	project.Project
	Mode          Mode
	SkippedImages int
}
