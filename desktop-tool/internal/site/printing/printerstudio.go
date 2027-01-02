package printing

var PrinterStudio = []Config{
	{
		Name:          "PrinterStudio",
		BaseURL:       "https://www.printerstudio.com",
		StartingRoute: "personalized/custom-playing-cards-blank-cards.html",
		Stocks: map[string]string{
			"(S30) Standard Smooth": "Standard (smooth)",
			"(S33) Superior Smooth": "Superior (smooth)",
			"(M31) Linen":           "Premium (linen)",
			"(P10) Plastic":         "Plastic (100%)",
		},
	},
	{
		Name:          "PrinterStudioUK",
		BaseURL:       "https://www.printerstudio.co.uk",
		StartingRoute: "personalised/custom-playing-cards-blank-cards.html",
		Stocks: map[string]string{
			"(S30) Standard Smooth": "Standard (smooth)",
			"(S33) Superior Smooth": "Superior (smooth)",
			"(M31) Linen":           "Premium (linen)",
			"(P10) Plastic":         "Plastic (100%)",
		},
	},
	{
		Name:          "PrinterStudioDE",
		BaseURL:       "https://www.printerstudio.de",
		StartingRoute: "machen/blanko-spielkarten-63x88mm-personalisieren.html",
		Stocks: map[string]string{
			"(S30) Standard Smooth": "Standard (glatt)",
			"(S33) Superior Smooth": "Super (glatt)",
			"(M31) Linen":           "Premium (linen)",
			"(P10) Plastic":         "Kunststoff",
		},
	},
	{
		Name:          "PrinterStudioES",
		BaseURL:       "https://www.printerstudio.es",
		StartingRoute: "personalizado/tarjetas-personalizadas-en-blanco.html",
		Stocks: map[string]string{
			"(S30) Standard Smooth": "Estándar (suave)",
			"(S33) Superior Smooth": "Superior (suave)",
			"(M31) Linen":           "De priméra calidad (lino)",
			"(P10) Plastic":         "Plástico (suave)",
		},
	},
	{
		Name:          "PrinterStudioFR",
		BaseURL:       "https://www.printerstudio.fr",
		StartingRoute: "personnalise/cartes-de-jeu-sur-mesure-cartes-blanches.html",
		Stocks: map[string]string{
			"(S30) Standard Smooth": "Standard (lisse)",
			"(S33) Superior Smooth": "Supérieur (lisse)",
			"(M31) Linen":           "Premium (lin)",
			"(P10) Plastic":         "Plastique (100%)",
		},
	},
}
