import { strFromU8, strToU8, unzipSync } from "fflate";

import {
  sanitiseFileName,
  writeImageZip,
  ZipImage,
} from "@/features/download/imageZip";

const createImages = (count: number): Array<ZipImage> =>
  Array.from({ length: count }, (_, index) => ({
    fileName: `Card ${index}.png`,
    url: `https://cdn.test/${index}`,
  }));

const createTarget = () => {
  const chunks: Array<Uint8Array> = [];
  const target = {
    write: jest.fn(async (chunk: FileSystemWriteChunkType) => {
      if (!(chunk instanceof Uint8Array)) throw new Error("Expected ZIP bytes");
      chunks.push(chunk);
    }),
    close: jest.fn(async () => undefined),
    abort: jest.fn(async () => undefined),
  };
  const readEntries = () =>
    Object.entries(unzipSync(Buffer.concat(chunks))).map(([name, contents]) => [
      name,
      strFromU8(contents),
    ]);
  return { target, readEntries };
};

const mockFetch = (getResponse: (url: string) => Promise<Response>) =>
  jest
    .spyOn(global, "fetch")
    .mockImplementation((url) => getResponse(url as string));

const createResponse = (contents: string, ok: boolean = true) =>
  ({
    ok,
    arrayBuffer: async () => strToU8(contents).buffer,
  } as Response);

const writeZip = (
  target: ReturnType<typeof createTarget>["target"],
  images: Array<ZipImage>,
  signal: AbortSignal = new AbortController().signal,
  onProgress: (completed: number) => void = () => undefined
) =>
  writeImageZip(target, images, {
    signal,
    onProgress,
    runTask: (task) => task(),
  });

describe("writeImageZip", () => {
  test("images are zipped in order when they arrive out of order", async () => {
    mockFetch(async (url) => {
      const index = Number(url.split("/").at(-1));
      await new Promise((resolve) => setTimeout(resolve, 20 - index));
      return createResponse(`contents ${index}`);
    });
    const { target, readEntries } = createTarget();
    const onProgress = jest.fn();

    const failedImages = await writeZip(
      target,
      createImages(15),
      undefined,
      onProgress
    );

    expect(failedImages).toEqual([]);
    expect(readEntries()).toEqual(
      createImages(15).map(({ fileName }, index) => [
        fileName,
        `contents ${index}`,
      ])
    );
    expect(onProgress.mock.calls.map(([completed]) => completed)).toEqual(
      Array.from({ length: 15 }, (_, index) => index + 1)
    );
    expect(target.close).toHaveBeenCalledTimes(1);
  });

  test("no more than ten images are held at once", async () => {
    let started = 0;
    let written = 0;
    let mostHeld = 0;
    mockFetch(async () => {
      started += 1;
      mostHeld = Math.max(mostHeld, started - written);
      return createResponse("contents");
    });
    const { target } = createTarget();

    await writeZip(target, createImages(40), undefined, (completed) => {
      written = completed;
    });

    expect(started).toBe(40);
    expect(mostHeld).toBe(10);
  });

  test("images which fail to download are left out and returned", async () => {
    mockFetch(async (url) => {
      if (url.endsWith("/1")) throw new TypeError("offline");
      return createResponse("contents", !url.endsWith("/2"));
    });
    const { target, readEntries } = createTarget();
    const images = [
      ...createImages(4),
      { fileName: "No URL.png", url: undefined },
    ];

    const failedImages = await writeZip(target, images);

    expect(failedImages).toEqual([images[1], images[2], images[4]]);
    expect(readEntries().map(([name]) => name)).toEqual([
      "Card 0.png",
      "Card 3.png",
    ]);
  });

  test("the zip is discarded when every image fails to download", async () => {
    mockFetch(async () => createResponse("not found", false));
    const { target } = createTarget();

    expect(await writeZip(target, createImages(3))).toHaveLength(3);
    expect(target.abort).toHaveBeenCalledTimes(1);
    expect(target.close).not.toHaveBeenCalled();
  });

  test("the zip is discarded when cancelled part of the way through", async () => {
    mockFetch(async () => createResponse("contents"));
    const { target } = createTarget();
    const abortController = new AbortController();

    await expect(
      writeZip(
        target,
        createImages(20),
        abortController.signal,
        (completed) => completed === 3 && abortController.abort()
      )
    ).rejects.toHaveProperty("name", "AbortError");
    expect(target.abort).toHaveBeenCalledTimes(1);
    expect(target.close).not.toHaveBeenCalled();
  });

  test("the zip is discarded when cancelled while writing the last image", async () => {
    mockFetch(async () => createResponse("contents"));
    const { target } = createTarget();
    const abortController = new AbortController();
    target.write.mockImplementation(async () => abortController.abort());

    await expect(
      writeZip(target, createImages(1), abortController.signal)
    ).rejects.toHaveProperty("name", "AbortError");
    expect(target.abort).toHaveBeenCalledTimes(1);
    expect(target.close).not.toHaveBeenCalled();
  });

  test("the zip is discarded when it can't be written", async () => {
    mockFetch(async () => createResponse("contents"));
    const { target } = createTarget();
    target.write.mockRejectedValue(new Error("disk full"));

    await expect(writeZip(target, createImages(3))).rejects.toThrow(
      "disk full"
    );
    expect(target.abort).toHaveBeenCalledTimes(1);
  });
});

describe("sanitiseFileName", () => {
  test.each([
    ["Fire // Ice (abc).png", "Fire __ Ice (abc).png"],
    ['What? "Yes": <no>|*.png', "What_ _Yes__ _no___.png"],
    ["Lim-Dûl's Vault (abc).png", "Lim-Dûl's Vault (abc).png"],
  ])("%s", (fileName, expected) => {
    expect(sanitiseFileName(fileName)).toBe(expected);
  });
});
