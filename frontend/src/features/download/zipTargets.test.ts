// jsdom's File is missing arrayBuffer
import { File } from "buffer";
import { saveAs } from "file-saver";

import {
  openZipTarget,
  removeStoredZips,
} from "@/features/download/zipTargets";

jest.mock("file-saver", () => ({ saveAs: jest.fn() }));

const SmallZipSize = 1_000_000;
const LargeZipSize = 6_000_000_000;
const Now = new Date("2026-01-01T12:00:00Z").getTime();
const minutesAgo = (minutes: number) => Now - minutes * 60 * 1000;

class FakeFileHandle {
  file: File;
  remove = jest.fn(async () => undefined);
  writeError: Error | undefined;

  constructor(contents: string = "", lastModified: number = Now) {
    this.file = new File([contents], "file", { lastModified });
  }

  getFile = async () => this.file;

  createWritable = async () => {
    const chunks: Array<Uint8Array<ArrayBuffer>> = [];
    return {
      write: async (chunk: Uint8Array<ArrayBuffer>) => {
        if (this.writeError) throw this.writeError;
        chunks.push(chunk);
      },
      close: async () => {
        this.file = new File(chunks, "file");
      },
      abort: async () => undefined,
    };
  };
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

const mockSaveFilePicker = (showSaveFilePicker: () => Promise<unknown>) =>
  Object.assign(window, { showSaveFilePicker });

const writeBytes = async (...bytes: Array<number>) => {
  const target = await openZipTarget("images.zip", SmallZipSize);
  await target!.write(new Uint8Array(bytes));
  return target!;
};

const expectSavedBytes = async (...bytes: Array<number>) => {
  expect(saveAs).toHaveBeenCalledTimes(1);
  const [blob, name] = jest.mocked(saveAs).mock.calls[0];
  expect(name).toBe("images.zip");
  expect([...new Uint8Array(await (blob as Blob).arrayBuffer())]).toEqual(
    bytes
  );
};

beforeEach(() => {
  jest.spyOn(Date, "now").mockReturnValue(Now);
  Object.assign(global, { FileSystemFileHandle: FakeFileHandle });
});

afterEach(() => {
  jest.mocked(saveAs).mockReset();
  Reflect.deleteProperty(window, "showSaveFilePicker");
  Reflect.deleteProperty(navigator, "storage");
});

describe("choosing where to save the zip", () => {
  test("the zip is written to the file the user picked", async () => {
    const handle = new FakeFileHandle();
    mockSaveFilePicker(async () => handle);

    const target = await writeBytes(1, 2);
    await target.close();

    expect(handle.file.size).toBe(2);
    expect(saveAs).not.toHaveBeenCalled();
  });

  test("there is no target when the user cancels the file picker", async () => {
    mockSaveFilePicker(async () => {
      throw new DOMException("cancelled", "AbortError");
    });

    expect(await openZipTarget("images.zip", SmallZipSize)).toBeNull();
  });

  test("aborting removes the empty file the browser created", async () => {
    const handle = new FakeFileHandle();
    mockSaveFilePicker(async () => handle);

    await (await writeBytes(1)).abort();

    expect(handle.remove).toHaveBeenCalledTimes(1);
  });

  test("aborting keeps an existing file the user picked", async () => {
    const handle = new FakeFileHandle("existing contents");
    mockSaveFilePicker(async () => handle);

    await (await writeBytes(1)).abort();

    expect(handle.remove).not.toHaveBeenCalled();
  });

  test("failing to write to the file the user picked is explained", async () => {
    const files = new Map<string, FakeFileHandle>();
    mockStorage(files);
    const handle = new FakeFileHandle();
    handle.createWritable = async () => {
      throw new DOMException("locked", "NoModificationAllowedError");
    };
    mockSaveFilePicker(async () => handle);

    await expect(openZipTarget("images.zip", SmallZipSize)).rejects.toThrow(
      "Try saving it somewhere else."
    );
    expect(handle.remove).toHaveBeenCalledTimes(1);
    expect(files.size).toBe(0);
  });

  test("the zip is collected in memory when the file picker is blocked", async () => {
    mockSaveFilePicker(async () => {
      throw new DOMException("no user activation", "SecurityError");
    });

    await (await writeBytes(1, 2)).close();

    await expectSavedBytes(1, 2);
  });

  test("the zip is stored then downloaded when there is no file picker", async () => {
    const files = new Map<string, FakeFileHandle>();
    mockStorage(files);

    await (await writeBytes(1, 2)).close();

    expect(files.size).toBe(1);
    await expectSavedBytes(1, 2);
  });

  test("aborting removes the stored zip", async () => {
    const files = new Map<string, FakeFileHandle>();
    mockStorage(files);

    await (await writeBytes(1)).abort();

    expect(files.size).toBe(0);
    expect(saveAs).not.toHaveBeenCalled();
  });

  test("running out of storage is explained", async () => {
    const files = new Map<string, FakeFileHandle>();
    mockStorage(files);
    const target = await openZipTarget("images.zip", SmallZipSize);
    [...files.values()][0].writeError = new DOMException(
      "",
      "QuotaExceededError"
    );

    await expect(target!.write(new Uint8Array([1]))).rejects.toThrow(
      "Try downloading individual files instead."
    );
  });

  test("the zip is collected in memory when there is no storage", async () => {
    await (await writeBytes(1, 2)).close();

    await expectSavedBytes(1, 2);
  });
});

describe("large zips", () => {
  test("are rejected when they would be collected in memory", async () => {
    await expect(openZipTarget("images.zip", LargeZipSize)).rejects.toThrow(
      "Try downloading individual files instead."
    );
  });

  test("are rejected when the file picker is blocked and there is no storage", async () => {
    mockSaveFilePicker(async () => {
      throw new DOMException("no user activation", "SecurityError");
    });

    await expect(openZipTarget("images.zip", LargeZipSize)).rejects.toThrow(
      "Try downloading individual files instead."
    );
  });

  test("are stored when the file picker is blocked", async () => {
    mockSaveFilePicker(async () => {
      throw new DOMException("no user activation", "SecurityError");
    });
    mockStorage(new Map());

    expect(await openZipTarget("images.zip", LargeZipSize)).not.toBeNull();
  });

  test("are allowed when they are written to disk", async () => {
    mockStorage(new Map());

    expect(await openZipTarget("images.zip", LargeZipSize)).not.toBeNull();
  });
});

describe("running low on storage", () => {
  const RecentZipName = "mpc-autofill-export-recent.zip";
  const createFiles = () =>
    new Map([[RecentZipName, new FakeFileHandle("123456", minutesAgo(1))]]);

  test("a recent zip is kept when there is room for both", async () => {
    const files = createFiles();
    mockStorage(files, 12);

    await openZipTarget("images.zip", 6);

    expect(files.size).toBe(2);
    expect(files.has(RecentZipName)).toBe(true);
  });

  test("a recent zip is removed when there isn't room for both", async () => {
    const files = createFiles();
    mockStorage(files, 10);

    await openZipTarget("images.zip", 6);

    expect(files.size).toBe(1);
    expect(files.has(RecentZipName)).toBe(false);
  });

  test("zips which can't fit are rejected before anything is stored", async () => {
    const files = new Map<string, FakeFileHandle>();
    mockStorage(files, LargeZipSize - 1);

    await expect(openZipTarget("images.zip", LargeZipSize)).rejects.toThrow(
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
