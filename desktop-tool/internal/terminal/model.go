package terminal

import (
	"fmt"
	"strings"

	"github.com/charmbracelet/bubbles/progress"
	tea "github.com/charmbracelet/bubbletea"
	"github.com/charmbracelet/x/ansi"
)

type hideProgress struct{}

type progressModel struct {
	hidden bool
	progressStatus
	bar           progress.Model
	width, height int
}

func newProgressModel(status progressStatus, width, height int) progressModel {
	return progressModel{
		progressStatus: status,
		width:          width,
		height:         height,
		bar:            progress.New(progress.WithSolidFill("#54B9AC"), progress.WithoutPercentage()),
	}
}

func (p progressModel) Init() tea.Cmd { return nil }

func (p progressModel) Update(msg tea.Msg) (tea.Model, tea.Cmd) {
	switch msg := msg.(type) {
	case hideProgress:
		p.hidden = true
	case tea.WindowSizeMsg:
		p.width, p.height = msg.Width, msg.Height
	case progressStatus:
		p.progressStatus = msg
	}
	return p, nil
}

func (p progressModel) View() string {
	if p.hidden || p.width < 2 || p.height < 5 {
		return ""
	}
	width := p.width - 1
	var lines []string
	line := fmt.Sprintf("State: %s, Action: %s", p.state, p.action)
	lines = append(lines, ansi.Truncate(line, width, "…"))
	row := func(label string, count, total int) {
		summary := fmt.Sprintf("%d/%d", count, total)
		available := width - 22 - len(summary)
		text := fmt.Sprintf("%-20s %s", label, summary)
		if available >= 4 {
			p.bar.Width = min(available, 60)
			text = fmt.Sprintf("%-20s %s %s", label, p.bar.ViewAs(float64(count)/float64(max(1, total))), summary)
		}
		lines = append(lines, ansi.Truncate(text, width, "…"))
	}
	row("Projects Auto-Filled", p.projects, p.TotalProjects)
	row("Images Downloaded", p.downloaded, p.totalImages)
	row("Images Uploaded", p.uploaded, p.totalImages)
	return strings.Join(lines, "\n") + "\n"
}
