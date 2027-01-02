package images

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"slices"
	"sync/atomic"
	"testing"
	"time"

	"mpc-autofill/internal/order"
)

func TestDownloadReuse(t *testing.T) {
	var calls atomic.Int32
	q := NewQueue(context.Background(), func(context.Context, order.Image) (string, error) {
		calls.Add(1)
		return filepath.Join(fixtureDir, "test_image.png"), nil
	})
	defer q.Close()
	front := order.Image{ID: "shared", Source: "Google Drive", Name: "front"}
	back := front
	back.Name = "back"
	first := q.Download(Group([]order.Image{front, {}, front}))
	second := q.Download(Group([]order.Image{{}, back}))
	a, b := <-first, <-second
	if a.Err != nil || b.Err != nil || a.PID == "" || a.PID != b.PID {
		t.Fatalf("front %+v, back %+v", a, b)
	}
	if a.Name != "front" || b.Name != "back" || !slices.Equal(a.Slots, []int{0, 2}) || !slices.Equal(b.Slots, []int{1}) {
		t.Fatalf("front %+v, back %+v", a, b)
	}
	if _, ok := <-first; ok {
		t.Fatal("duplicate download")
	}
	local := order.Image{ID: front.ID, Source: "Local File"}
	count := 0
	for result := range q.Download(Group([]order.Image{front, local})) {
		if result.Err != nil {
			t.Fatal(result.Err)
		}
		count++
	}
	if count != 2 || calls.Load() != 2 {
		t.Fatalf("%d results and %d resolutions", count, calls.Load())
	}
}

func TestFailedDownloadCanRetry(t *testing.T) {
	failure := errors.New("unavailable")
	var attempts atomic.Int32
	q := NewQueue(context.Background(), func(context.Context, order.Image) (string, error) {
		if attempts.Add(1) == 1 {
			return "", failure
		}
		return filepath.Join(fixtureDir, "test_image.png"), nil
	})
	defer q.Close()
	batch := Group([]order.Image{{ID: "retry"}})
	if first := <-q.Download(batch); !errors.Is(first.Err, failure) {
		t.Fatal(first)
	}
	if second := <-q.Download(batch); second.Err != nil || second.PID == "" {
		t.Fatal(second)
	}
}

func TestQueueCloseCancelsOutstandingDownloads(t *testing.T) {
	started := make(chan string, downloadWorkers+1)
	var active atomic.Int32
	q := NewQueue(context.Background(), func(ctx context.Context, image order.Image) (string, error) {
		active.Add(1)
		defer active.Add(-1)
		started <- image.ID
		<-ctx.Done()
		return "", ctx.Err()
	})
	cards := make([]order.Image, downloadWorkers+1)
	for i := range cards {
		cards[i].ID = fmt.Sprint(i)
	}
	first := q.Download(Group(cards[:1]))
	second := q.Download(Group(cards))
	seen := make(map[string]bool)
	timeout := time.After(5 * time.Second)
	for i := 0; i < downloadWorkers; i++ {
		select {
		case id := <-started:
			seen[id] = true
		case <-timeout:
			q.Close()
			t.Fatal("workers did not start")
		}
	}
	q.Close()
	if len(seen) != downloadWorkers || len(started) > 0 || active.Load() != 0 {
		t.Fatalf("started %v, extra %d, active %d", seen, len(started), active.Load())
	}
	for _, results := range []<-chan Download{first, second} {
		if result, ok := <-results; ok {
			t.Fatalf("received cancelled download %+v", result)
		}
	}
}
