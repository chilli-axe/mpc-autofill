package cli

import (
	"encoding/json"
	"errors"
	"io"

	"mpc-autofill/internal/fulfillment"
)

type projectResult struct {
	Name          string           `json:"name"`
	Mode          fulfillment.Mode `json:"mode"`
	Quantity      int              `json:"quantity"`
	Stock         string           `json:"stock"`
	Foil          bool             `json:"foil"`
	ReviewURL     string           `json:"review_url"`
	SkippedImages int              `json:"skipped_images"`
}

type runResult struct {
	Projects []projectResult `json:"projects"`
	Error    string          `json:"error,omitempty"`
}

func writeJSON(out io.Writer, results []fulfillment.Result, runErr error) error {
	r := runResult{Projects: make([]projectResult, len(results))}
	for i, result := range results {
		r.Projects[i] = projectResult{
			Name: result.Name, Mode: result.Mode, Quantity: result.Quantity,
			Stock: result.Stock, Foil: result.Foil,
			ReviewURL: result.ReviewURL, SkippedImages: result.SkippedImages,
		}
	}
	if runErr != nil {
		r.Error = runErr.Error()
	}
	if err := json.NewEncoder(out).Encode(r); err != nil {
		return errors.Join(runErr, err)
	}
	return runErr
}
