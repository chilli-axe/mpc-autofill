package browser

import (
	"context"
	"errors"
	"fmt"
	"io"
	"time"
)

type Session interface {
	connect(context.Context, string) error
	Navigate(context.Context, string) error
	Evaluate(context.Context, string, any) error
	Cookies(context.Context, string, []string) ([]Cookie, error)
	UpdateCookie(context.Context, CookieChange) error
	quit()
}

var ErrNavigation = errors.New("page changed during navigation")

type Browser struct {
	stop      io.WriteCloser
	Reviewing bool
	Profile   string
	Done      chan struct{}
	Session
}

func (b *Browser) Quit() { b.quit() }

func (b *Browser) Close() {
	if s, ok := b.Session.(*Safari); ok {
		if b.Reviewing {
			io.WriteString(b.stop, s.id)
			b.stop.Close()
			return
		}
		s.quit()
		b.stop.Close()
		<-b.Done
		return
	}
	defer b.stop.Close()
	if b.Reviewing {
		return
	}
	b.quit()
	select {
	case <-b.Done:
	case <-time.After(3 * time.Second):
		b.stop.Write([]byte{1})
		<-b.Done
	}
}

func (b *Browser) Wait(ctx context.Context, ready func() (bool, error)) error {
	poll := time.NewTicker(350 * time.Millisecond)
	defer poll.Stop()
	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-b.Done:
			return fmt.Errorf("browser closed")
		case <-poll.C:
			ok, err := ready()
			if errors.Is(err, ErrNavigation) {
				continue
			}
			if err != nil || ok {
				return err
			}
		}
	}
}
