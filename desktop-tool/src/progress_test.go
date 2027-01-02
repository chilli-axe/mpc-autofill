package src

import (
	"bytes"
	"strings"
	"testing"
	"time"

	tea "github.com/charmbracelet/bubbletea"
	"github.com/charmbracelet/x/ansi"
)

func TestProgressLayout(t *testing.T) {
	p := NewProgress(1, 3)
	p.state = "Inserting Fronts"
	p.action = "Uploading \"" + strings.Repeat("島", 80) + ".png\""
	p.totalImages = 100
	p.downloaded = 98
	p.uploaded = 82
	for _, width := range []int{22, 40, 80, 160} {
		text := strings.TrimSuffix(newProgressModel(p.progressStatus, width+1, 24).View(), "\n")
		lines := strings.Split(text, "\n")
		if len(lines) != 4 {
			t.Fatal(text)
		}
		for _, line := range lines {
			if ansi.StringWidth(line) > width {
				t.Fatalf("overflow at %d: %s", width, line)
			}
		}
		if width >= 40 {
			for _, word := range []string{"State: Inserting Fronts", "Projects Auto-Filled", "1/3", "Images Downloaded", "98/100", "Images Uploaded", "82/100"} {
				if !strings.Contains(text, word) {
					t.Fatalf("missing %s: %s", word, text)
				}
			}
		}
	}
}

func TestProgressUpdates(t *testing.T) {
	status := progressStatus{state: "Inserting Fronts", totalImages: 5, TotalProjects: 2}
	model := newProgressModel(status, 80, 24)
	status.uploaded = 3
	updated, _ := model.Update(status)
	if !strings.Contains(updated.View(), "3/5") || strings.Contains(model.View(), "3/5") {
		t.Fatal(updated.View())
	}
	small, _ := updated.Update(tea.WindowSizeMsg{Width: 30, Height: 3})
	if small.View() != "" {
		t.Fatal("not enough rows for progress")
	}
	resized, _ := small.Update(tea.WindowSizeMsg{Width: 40, Height: 10})
	if !strings.Contains(resized.View(), "3/5") {
		t.Fatal(resized.View())
	}
}

func TestInlineProgress(t *testing.T) {
	var out bytes.Buffer
	p := NewProgress(0, 2)
	p.totalImages = 2
	p.run(&out, 80, 24)
	program := p.program
	p.downloaded = 2
	p.uploaded = 2
	p.program.Send(tea.Println("Review first project")())
	p.finish()
	p.start(CardOrder{Fronts: []CardImage{{ID: "1"}, {ID: "2"}, {ID: "3"}, {ID: "4"}, {ID: "5"}}})
	if p.program != program || p.projects != 1 || p.downloaded != 0 || p.uploaded != 0 || p.totalImages != 5 {
		t.Fatal("expected the same renderer with fresh image counts", p.progressStatus)
	}
	p.setState("Inserting Fronts", "N/A")
	p.program.Send(tea.Println("Retrying a card")())
	for i := 0; i < 5; i++ {
		p.completeImage()
	}
	p.finish()
	text := ansi.Strip(out.String())
	for _, want := range []string{"Review first project", "Retrying a card", "State: Finished", "2/2", "5/5"} {
		if !strings.Contains(text, want) {
			t.Fatalf("missing %q in %q", want, text)
		}
	}
	if p.program != nil {
		t.Fatal("renderer still active after finishing")
	}
}

func TestProgressBetweenPrompts(t *testing.T) {
	var out bytes.Buffer
	p := NewProgress(0, 2)
	p.PauseBetweenProjects = true
	p.run(&out, 80, 24)
	p.program.Send(tea.Println("Review first project")())
	p.finish()
	if p.program != nil || p.projects != 1 {
		t.Fatal("expected progress to pause for input")
	}
	if !strings.Contains(ansi.Strip(out.String()), "Review first project") {
		t.Fatal("missing review message before prompt")
	}
	hidden, _ := newProgressModel(p.progressStatus, 80, 24).Update(hideProgress{})
	if hidden.View() != "" {
		t.Fatal("progress display still visible during prompt")
	}
	p.run(&out, 80, 24)
	p.finish()
	if p.program != nil || !strings.Contains(ansi.Strip(out.String()), "2/2") {
		t.Fatal("missing final project count")
	}
}

func TestElapsedTime(t *testing.T) {
	if got := elapsedTime(3662 * time.Second); got != "Elapsed time: 1 hour, 1 minute and 2 seconds." {
		t.Fatal(got)
	}
	if got := elapsedTime(1 * time.Second); got != "Elapsed time: 0 minutes and 1 second." {
		t.Fatal(got)
	}
}
