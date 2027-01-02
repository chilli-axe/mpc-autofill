package order

type Printing struct {
	Stock string
	Foil  bool
}

func (p Printing) Finish() string {
	if p.Foil {
		return "foil"
	}
	return "nonfoil"
}
