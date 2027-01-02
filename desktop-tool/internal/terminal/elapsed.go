package terminal

import (
	"fmt"
	"time"
)

func ElapsedTime(duration time.Duration) string {
	unit := func(n int, label string) string {
		if n != 1 {
			label += "s"
		}
		return fmt.Sprintf("%d %s", n, label)
	}
	seconds := int(duration.Seconds())
	hours := ""
	if seconds >= 3600 {
		hours = unit(seconds/3600, "hour") + ", "
	}
	return "Elapsed time: " + hours + unit(seconds/60%60, "minute") + " and " + unit(seconds%60, "second") + "."
}
