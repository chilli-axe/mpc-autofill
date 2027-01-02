package order

type Card struct {
	Front, Back Image
}

type Image struct {
	ID, Source, Name string
}

type ImageReference struct {
	ID, Source string
}

func (i Image) Reference() ImageReference {
	return ImageReference{ID: i.ID, Source: i.Source}
}
