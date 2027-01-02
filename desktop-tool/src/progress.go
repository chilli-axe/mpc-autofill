package src

import (
	"fmt"
	"io"
	"os"
	"strings"
	"time"

	"github.com/charmbracelet/bubbles/progress"
	tea "github.com/charmbracelet/bubbletea"
	"github.com/charmbracelet/x/ansi"
	"github.com/charmbracelet/x/term"
)

type progressStatus struct {
	projects, TotalProjects           int
	downloaded, uploaded, totalImages int
	state, action                     string
}

type Progress struct {
	progressStatus
	PauseBetweenProjects bool
	program              *tea.Program
	done                 chan error
}

func NewProgress(completed, total int) *Progress {
	return &Progress{progressStatus: progressStatus{projects: completed, TotalProjects: total}}
}

func (p *Progress) start(order CardOrder) {
	p.totalImages = imageCount(order.Fronts) + imageCount(order.Backs)
	p.downloaded, p.uploaded = 0, 0
	p.state, p.action = "Initialising", "N/A"
	if p.program != nil {
		p.draw()
		return
	}
	width, height, err := term.GetSize(os.Stderr.Fd())
	if err != nil {
		return
	}
	p.run(os.Stderr, width, height)
}

func (p *Progress) run(out io.Writer, width, height int) {
	p.program = tea.NewProgram(newProgressModel(p.progressStatus, width, height),
		tea.WithOutput(out),
		tea.WithInput(nil),
		tea.WithoutSignalHandler(),
		tea.WithoutBracketedPaste(),
	)
	p.done = make(chan error, 1)
	go func() {
		_, err := p.program.Run()
		p.done <- err
	}()
}

func (p *Progress) stop() {
	if p.program == nil {
		return
	}
	p.program.Quit()
	err := <-p.done
	p.program = nil
	p.done = nil
	if err != nil {
		warning.Printf("Progress display: %v", err)
	}
}

func (p *Progress) draw() {
	if p.program != nil {
		p.program.Send(p.progressStatus)
	}
}

func (p *Progress) finish() {
	p.projects++
	if p.projects == p.TotalProjects {
		p.setState("Finished", "N/A")
		p.stop()
	} else if p.PauseBetweenProjects && p.program != nil {
		p.program.Send(hideProgress{})
		p.stop()
	} else {
		p.setState("Project complete", "N/A")
	}
}

func imageCount(cards []CardImage) int {
	ids := map[string]bool{}
	for _, card := range cards {
		if card.ID != "" {
			ids[card.ID] = true
		}
	}
	return len(ids)
}

func (p *Progress) completeImage() {
	p.uploaded++
	p.draw()
}

func (p *Progress) setState(state, action string) {
	p.state, p.action = state, action
	p.draw()
}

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

type progressWriter struct {
	p   *Progress
	out *os.File
}

func (w progressWriter) Write(data []byte) (int, error) {
	if w.p.program == nil || !term.IsTerminal(w.out.Fd()) {
		return w.out.Write(data)
	}
	// Send synchronously so the last message is queued before Quit.
	w.p.program.Send(tea.Println(strings.TrimSuffix(string(data), "\n"))())
	return len(data), nil
}

func (p *Progress) printResult(result ProjectResult) {
	if result.SkippedImages > 0 {
		fmt.Fprintf(progressWriter{p, os.Stderr}, "Warning: %d images were skipped. Review missing slots before ordering.\n", result.SkippedImages)
	}
	fmt.Fprintf(progressWriter{p, os.Stdout}, "Review or share your project (anyone with the link can edit it): %s\n", result.ReviewURL)
}

func elapsedTime(duration time.Duration) string {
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
