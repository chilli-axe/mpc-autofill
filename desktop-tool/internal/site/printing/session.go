package printing

import (
	"net/http"
	"time"

	"mpc-autofill/internal/browser"
)

type session struct {
	site    Config
	client  *http.Client
	browser *browser.Browser
}

func newSession(site Config) session {
	return session{site: site, client: &http.Client{Timeout: 120 * time.Second, Jar: newJar()}}
}

func (s *session) Close() {
	if s.browser != nil {
		s.browser.Close()
	}
	s.client.CloseIdleConnections()
}
