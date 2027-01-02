package fulfillment

import "mpc-autofill/internal/planning"

type Request struct {
	Project planning.PlannedProject
	Mode    Mode
}
