package fulfillment

type Mode string

const (
	New      Mode = "new"
	Append   Mode = "append"
	Continue Mode = "continue"
)
