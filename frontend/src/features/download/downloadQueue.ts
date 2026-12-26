import { Queue } from "async-await-queue";

export const MaxConcurrentDownloads = 10;

interface DownloadTask {
  controller: AbortController;
  kind: "download" | "part";
}

export class DownloadQueue {
  private queue = new Queue<DownloadTask>(MaxConcurrentDownloads, 50);
  private controllers = new Map<string, AbortController>();

  register(id: string) {
    const controller = new AbortController();
    this.controllers.set(id, controller);
    return controller;
  }

  finish(id: string) {
    this.controllers.delete(id);
  }

  cancel(id: string) {
    const controller = this.controllers.get(id);
    controller?.abort();
    this.cancelWaiting((task) => task.controller === controller);
  }

  terminateQueuedDownloads() {
    this.cancelWaiting((task) => task.kind === "download");
  }

  private cancelWaiting(matches: (task: DownloadTask) => boolean) {
    const waiting = this.queue.queueWaiting;
    const keep = [];
    let job;
    while ((job = waiting.pop())) {
      if (matches(job.hash)) {
        job.hash.controller.abort();
        // Release wait() so the caller can finish without acquiring a slot.
        job.start.signal();
      } else {
        keep.push(job);
      }
    }
    keep.forEach((job) => waiting.push(job));
  }

  async run<T>(
    controller: AbortController,
    work: () => Promise<T>,
    kind: DownloadTask["kind"] = "download"
  ): Promise<T> {
    controller.signal.throwIfAborted();
    const task = { controller, kind };
    await this.queue.wait(task, kind === "part" ? 0 : -1);
    try {
      controller.signal.throwIfAborted();
      return await work();
    } finally {
      if (this.queue.queueRunning.has(task)) this.queue.end(task);
    }
  }
}
