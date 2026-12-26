// jsdom's File is missing arrayBuffer
import { File } from "buffer";

import {
  openZipTarget,
  removeStoredZips,
} from "@/features/download/zipTargets";

const SmallZipSize = 1_000_000;
const LargeZipSize = 6_000_000_000;
const Now = new Date("2026-01-01T12:00:00Z").getTime();
const minutesAgo = (minutes: number) => Now - minutes * 60 * 1000;

class FakeFileHandle {
  file: File;

  constructor(contents: string = "", lastModified: number = Now) {
    this.file = new File([contents], "file", { lastModified });
  }

  getFile = async () => this.file;

  async createWritable() {
    const chunks: Array<Uint8Array<ArrayBuffer>> = [];
    return {
      write: async (chunk: Uint8Array<ArrayBuffer>) => {
        chunks.push(chunk);
      },
      close: async () => {
        this.file = new File(chunks, "file");
      },
      abort: async () => undefined,
    };
  }
}

const mockStorage = (
  files: Map<string, FakeFileHandle>,
  quota: number = Infinity
) => {
  const directory = {
    getFileHandle: async (name: string) => {
      const handle = files.get(name) ?? new FakeFileHandle();
      files.set(name, handle);
      return handle;
    },
    removeEntry: async (name: string) => {
      files.delete(name);
    },
    entries: async function* () {
      yield* files.entries();
    },
  };
  const estimate = async () => ({
    quota,
    usage: [...files.values()].reduce(
      (total, { file }) => total + file.size,
      0
    ),
  });
  Object.assign(navigator, {
    storage: { getDirectory: async () => directory, estimate },
  });
};

beforeEach(() => {
  Object.assign(global, { FileSystemFileHandle: FakeFileHandle });
  jest.spyOn(Date, "now").mockReturnValue(Now);
});

afterEach(() => {
  Reflect.deleteProperty(navigator, "storage");
});

test("the stored zip can be read as a file after closing the stream", async () => {
  mockStorage(new Map());
  const { writable, handle } = await openZipTarget(SmallZipSize);
  await writable.write(new Uint8Array([1, 2, 3]));
  await writable.close();
  expect(new Uint8Array(await (await handle.getFile()).arrayBuffer())).toEqual(
    new Uint8Array([1, 2, 3])
  );
});

test("a failed writable stream creation leaves no temporary file", async () => {
  const files = new Map<string, FakeFileHandle>();
  mockStorage(files);
  jest
    .spyOn(FakeFileHandle.prototype, "createWritable")
    .mockRejectedValueOnce(new Error("unavailable"));
  await expect(openZipTarget(SmallZipSize)).rejects.toThrow("unavailable");
  expect(files.size).toBe(0);
});

describe("running low on storage", () => {
  const RecentZipName = "mpc-autofill-export-recent.zip";
  const createFiles = () =>
    new Map([[RecentZipName, new FakeFileHandle("123456", minutesAgo(1))]]);

  test("a recent zip is kept when there is room for both", async () => {
    const files = createFiles();
    mockStorage(files, 12);

    await openZipTarget(6);

    expect(files.size).toBe(2);
    expect(files.has(RecentZipName)).toBe(true);
  });

  test("a recent zip is kept when there isn't room for both", async () => {
    const files = createFiles();
    mockStorage(files, 10);

    await expect(openZipTarget(6)).rejects.toThrow(
      "Try downloading individual files instead."
    );
    expect(files.size).toBe(1);
    expect(files.has(RecentZipName)).toBe(true);
  });

  test("zips which can't fit are rejected before anything is stored", async () => {
    const files = new Map<string, FakeFileHandle>();
    mockStorage(files, LargeZipSize - 1);

    await expect(openZipTarget(LargeZipSize)).rejects.toThrow(
      "Try downloading individual files instead."
    );
    expect(files.size).toBe(0);
  });
});

describe("removeStoredZips", () => {
  test("a zip which can't be read doesn't stop others being removed", async () => {
    const unreadable = new FakeFileHandle("", minutesAgo(11));
    unreadable.getFile = async () => {
      throw new DOMException("removed by another tab", "NotFoundError");
    };
    const files = new Map([
      ["mpc-autofill-export-unreadable.zip", unreadable],
      ["mpc-autofill-export-old.zip", new FakeFileHandle("", minutesAgo(11))],
    ]);
    mockStorage(files);

    await removeStoredZips();

    expect([...files.keys()]).toEqual(["mpc-autofill-export-unreadable.zip"]);
  });

  test("only old zips are removed", async () => {
    const files = new Map([
      ["mpc-autofill-export-old.zip", new FakeFileHandle("", minutesAgo(11))],
      ["mpc-autofill-export-new.zip", new FakeFileHandle("", minutesAgo(9))],
      ["unrelated.zip", new FakeFileHandle("", minutesAgo(11))],
    ]);
    mockStorage(files);

    await removeStoredZips();

    expect([...files.keys()]).toEqual([
      "mpc-autofill-export-new.zip",
      "unrelated.zip",
    ]);
  });
});
