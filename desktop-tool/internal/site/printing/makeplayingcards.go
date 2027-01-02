package printing

var MakePlayingCards = Config{
	Name:          "MakePlayingCards",
	BaseURL:       "https://www.makeplayingcards.com",
	StartingRoute: "design/custom-blank-card.html",
	SupportsFoil:  true,
	Stocks: map[string]string{
		"(S27) Smooth":          "(S27) Smooth",
		"(S30) Standard Smooth": "(S30) Standard Smooth",
		"(S33) Superior Smooth": "(S33) Superior Smooth",
		"(M31) Linen":           "(M31) Linen",
		"(P10) Plastic":         "(P10) Plastic",
	},
	CreationParams: map[string]string{"packid": "PB_043", "processno": "PPR_0009"},
	ReuseURL:       "https://cd2.makeplayingcards.com/uploader/ck_product.ashx",
}
