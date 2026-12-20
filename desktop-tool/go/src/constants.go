package src

const ProjectMaxSize = 612
const threads = 5

type TargetSite struct {
	Name, BaseURL, StartingRoute string
	SupportsFoil                 bool
	Stocks                       map[string]string
}

var Sites = []TargetSite{
	{"MakePlayingCards", "https://www.makeplayingcards.com", "design/custom-blank-card.html", true, map[string]string{
		"(S27) Smooth":          "(S27) Smooth",
		"(S30) Standard Smooth": "(S30) Standard Smooth",
		"(S33) Superior Smooth": "(S33) Superior Smooth",
		"(M31) Linen":           "(M31) Linen",
		"(P10) Plastic":         "(P10) Plastic",
	}},
	{"PrinterStudio", "https://www.printerstudio.com", "personalized/custom-playing-cards-blank-cards.html", false, map[string]string{
		"(S30) Standard Smooth": "Standard (smooth)",
		"(S33) Superior Smooth": "Superior (smooth)",
		"(M31) Linen":           "Premium (linen)",
		"(P10) Plastic":         "Plastic (100%)",
	}},
	{"PrinterStudioUK", "https://www.printerstudio.co.uk", "personalised/custom-playing-cards-blank-cards.html", false, map[string]string{
		"(S30) Standard Smooth": "Standard (smooth)",
		"(S33) Superior Smooth": "Superior (smooth)",
		"(M31) Linen":           "Premium (linen)",
		"(P10) Plastic":         "Plastic (100%)",
	}},
	{"PrinterStudioDE", "https://www.printerstudio.de", "machen/blanko-spielkarten-63x88mm-personalisieren.html", false, map[string]string{
		"(S30) Standard Smooth": "Standard (glatt)",
		"(S33) Superior Smooth": "Super (glatt)",
		"(M31) Linen":           "Premium (linen)",
		"(P10) Plastic":         "Kunststoff",
	}},
	{"PrinterStudioES", "https://www.printerstudio.es", "personalizado/tarjetas-personalizadas-en-blanco.html", false, map[string]string{
		"(S30) Standard Smooth": "Estándar (suave)",
		"(S33) Superior Smooth": "Superior (suave)",
		"(M31) Linen":           "De priméra calidad (lino)",
		"(P10) Plastic":         "Plástico (suave)",
	}},
	{"PrinterStudioFR", "https://www.printerstudio.fr", "personnalise/cartes-de-jeu-sur-mesure-cartes-blanches.html", false, map[string]string{
		"(S30) Standard Smooth": "Standard (lisse)",
		"(S33) Superior Smooth": "Supérieur (lisse)",
		"(M31) Linen":           "Premium (lin)",
		"(P10) Plastic":         "Plastique (100%)",
	}},
}
