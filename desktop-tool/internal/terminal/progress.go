package terminal

import (
	"io"
	"os"

	tea "github.com/charmbracelet/bubbletea"
	"github.com/charmbracelet/x/term"
	"mpc-autofill/internal/logging"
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

func (p *Progress) Start() {
	p.totalImages = 0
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

func (p *Progress) Stop() {
	if p.program == nil {
		return
	}
	p.program.Quit()
	err := <-p.done
	p.program = nil
	p.done = nil
	if err != nil {
		logging.Warning.Printf("Progress display: %v", err)
	}
}

func (p *Progress) draw() {
	if p.program != nil {
		p.program.Send(p.progressStatus)
	}
}

func (p *Progress) Finish() {
	p.projects++
	if p.projects == p.TotalProjects {
		p.SetState("Finished", "N/A")
		p.Stop()
	} else if p.PauseBetweenProjects && p.program != nil {
		p.program.Send(hideProgress{})
		p.Stop()
	} else {
		p.SetState("Project complete", "N/A")
	}
}

func (p *Progress) SetActivity(action string) { p.SetState(p.state, action) }
func (p *Progress) SetImageTotal(n int) {
	p.totalImages = n
	p.draw()
}

func (p *Progress) Downloaded() {
	p.downloaded++
	p.draw()
}

func (p *Progress) CompleteImage() {
	p.uploaded++
	p.draw()
}

func (p *Progress) SetState(state, action string) {
	p.state, p.action = state, action
	p.draw()
}
