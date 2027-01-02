package images

import (
	"context"
	"sync"

	"mpc-autofill/internal/order"
)

const downloadWorkers = 5

type resolvedImage struct {
	path, pid string
	err       error
}

type Queue struct {
	ctx     context.Context
	cancel  context.CancelFunc
	jobs    chan order.Image
	done    sync.WaitGroup
	resolve func(context.Context, order.Image) (string, error)
	mu      sync.Mutex
	cache   map[order.ImageReference]resolvedImage
	pending map[order.ImageReference][]func(resolvedImage)
}

func NewQueue(ctx context.Context, resolve func(context.Context, order.Image) (string, error)) *Queue {
	ctx, cancel := context.WithCancel(ctx)
	q := &Queue{
		ctx:     ctx,
		cancel:  cancel,
		resolve: resolve,
		jobs:    make(chan order.Image),
		cache:   make(map[order.ImageReference]resolvedImage),
		pending: make(map[order.ImageReference][]func(resolvedImage)),
	}
	q.done.Add(downloadWorkers)
	for i := 0; i < downloadWorkers; i++ {
		go q.work()
	}
	return q
}

func (q *Queue) Close() {
	q.cancel()
	q.done.Wait()
}

func (q *Queue) work() {
	defer q.done.Done()
	for {
		select {
		case <-q.ctx.Done():
			return
		case image := <-q.jobs:
			q.finish(image.Reference(), q.load(image))
		}
	}
}

func (q *Queue) load(image order.Image) resolvedImage {
	if err := q.ctx.Err(); err != nil {
		return resolvedImage{err: err}
	}
	path, err := q.resolve(q.ctx, image)
	if err != nil {
		return resolvedImage{err: err}
	}
	pid, err := Identity(path)
	return resolvedImage{path: path, pid: pid, err: err}
}

func (q *Queue) Download(batch Batch) <-chan Download {
	results := make(chan Download, len(batch))
	q.done.Add(1)
	go func() {
		defer q.done.Done()
		var pending sync.WaitGroup
		for i := range batch {
			if q.ctx.Err() != nil {
				break
			}
			item := batch[i]
			pending.Add(1)
			q.submit(item.image, func(file resolvedImage) {
				if q.ctx.Err() == nil {
					results <- item.result(file)
				}
				pending.Done()
			})
		}
		pending.Wait()
		close(results)
	}()
	return results
}

func (q *Queue) submit(image order.Image, send func(resolvedImage)) {
	key := image.Reference()
	q.mu.Lock()
	if file, ok := q.cache[key]; ok {
		q.mu.Unlock()
		send(file)
		return
	}
	waiters := q.pending[key]
	q.pending[key] = append(waiters, send)
	q.mu.Unlock()
	if len(waiters) > 0 {
		return
	}
	select {
	case <-q.ctx.Done():
		q.finish(key, resolvedImage{err: q.ctx.Err()})
	case q.jobs <- image:
	}
}

func (q *Queue) finish(key order.ImageReference, file resolvedImage) {
	q.mu.Lock()
	if file.err == nil {
		q.cache[key] = file
	}
	waiters := q.pending[key]
	delete(q.pending, key)
	q.mu.Unlock()
	for _, send := range waiters {
		send(file)
	}
}
