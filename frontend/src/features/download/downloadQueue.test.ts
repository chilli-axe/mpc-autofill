import {
  DownloadQueue,
  MaxConcurrentDownloads,
} from "@/features/download/downloadQueue";

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

test("ZIP tasks share all ten slots and an individual download gets the next one", async () => {
  const queue = new DownloadQueue();
  const zip = queue.register("zip");
  const image = queue.register("image");
  const started: string[] = [];
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tasks = Array.from({ length: MaxConcurrentDownloads + 1 }, () =>
    queue.run(
      zip,
      async () => {
        started.push("zip");
        await blocked;
      },
      "part"
    )
  );
  await jest.advanceTimersByTimeAsync(1000);
  expect(started).toHaveLength(10);
  const individual = queue.run(image, async () => {
    started.push("image");
  });
  release();
  await jest.runAllTimersAsync();
  await Promise.all([...tasks, individual]);
  expect(started.slice(10)).toEqual(["image", "zip"]);
});

test("terminating queued downloads settles their promises and leaves active archive tasks alone", async () => {
  const queue = new DownloadQueue();
  const zip = queue.register("zip");
  const fetchImage = jest.fn(async () => undefined);
  const first = queue.run(zip, fetchImage, "part");
  const second = queue.run(zip, fetchImage, "part");
  const pending = queue.run(queue.register("image"), fetchImage);
  queue.terminateQueuedDownloads();
  await expect(pending).rejects.toHaveProperty("name", "AbortError");
  await jest.runAllTimersAsync();
  await Promise.all([first, second]);
  expect(fetchImage).toHaveBeenCalledTimes(2);
});

test("cancelling an archive aborts active and waiting tasks and preserves other downloads", async () => {
  const queue = new DownloadQueue();
  const zip = queue.register("zip");
  const active = queue.run(
    zip,
    () =>
      new Promise<void>((resolve, reject) => {
        zip.signal.addEventListener("abort", () => reject(zip.signal.reason));
      }),
    "part"
  );
  await jest.advanceTimersByTimeAsync(0);
  const pending = queue.run(zip, async () => undefined, "part");
  const individual = queue.run(queue.register("image"), async () => "image");
  queue.cancel("zip");
  await expect(active).rejects.toHaveProperty("name", "AbortError");
  await expect(pending).rejects.toHaveProperty("name", "AbortError");
  await jest.runAllTimersAsync();
  await expect(individual).resolves.toBe("image");
});
