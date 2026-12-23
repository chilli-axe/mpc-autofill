/**
 * Where a zip's bytes go as it is built, so that a large zip isn't held in memory where the browser can avoid it.
 * Adapted from Card Anvil, including work by Alex Taxiera.
 *
 *   - Chromium browsers write straight to a file the user picks.
 *   - Firefox and Safari write to the origin private file system (OPFS), then download the resulting file from disk.
 *   - Any other browser collects the zip in memory, so only small zips are allowed.
 */

import { saveAs } from "file-saver";

export interface ZipTarget {
  write: (chunk: Uint8Array) => Promise<void>;
  close: () => Promise<void>;
  abort: () => Promise<void>;
}

// not in lib.dom, as only Chromium browsers support it
interface SaveFilePickerWindow {
  showSaveFilePicker: (options: {
    suggestedName: string;
    types: Array<{
      description: string;
      accept: Record<string, Array<string>>;
    }>;
  }) => Promise<RemovableFileHandle>;
}

interface RemovableFileHandle extends FileSystemFileHandle {
  remove: () => Promise<void>;
}

const StoredZipPrefix = "mpc-autofill-export-";
// the browser doesn't tell us when it has finished copying a stored zip into the user's downloads
const StoredZipLifetimeMs = 10 * 60 * 1000;

// browsers can use several times the size of the zip in memory
const MaxMemoryZipSize = 500_000_000;

const ZipTooLargeMessage =
  "Your browser can't save a ZIP this large. Try downloading individual files instead.";

const canPickSaveFile = (
  value: Window
): value is Window & SaveFilePickerWindow => "showSaveFilePicker" in value;

/**
 * Returns null if the user cancelled choosing a file.
 * The file picker only opens in response to a click, so call this before awaiting anything else in a click handler.
 */
export async function openZipTarget(
  zipName: string,
  estimatedSize: number
): Promise<ZipTarget | null> {
  const handle = await pickSaveFile(zipName);
  if (handle === null) {
    return null;
  }
  if (handle !== undefined) {
    return openPickedFileTarget(handle);
  }
  return (
    (await openStoredFileTarget(zipName, estimatedSize)) ??
    createMemoryTarget(zipName, estimatedSize)
  );
}

/**
 * Returns null if the user cancelled, or undefined if the browser can't ask them to choose a file.
 */
async function pickSaveFile(
  zipName: string
): Promise<RemovableFileHandle | null | undefined> {
  if (!canPickSaveFile(window)) {
    return undefined;
  }
  try {
    return await window.showSaveFilePicker({
      suggestedName: zipName,
      types: [
        { description: "ZIP archive", accept: { "application/zip": [".zip"] } },
      ],
    });
  } catch (error) {
    return error instanceof DOMException && error.name === "AbortError"
      ? null
      : undefined;
  }
}

async function openPickedFileTarget(
  handle: RemovableFileHandle
): Promise<ZipTarget> {
  // the browser creates an empty file as soon as the user picks a new file name
  const removeFileIfEmpty = async () => {
    if ((await handle.getFile()).size === 0) {
      await handle.remove();
    }
  };
  try {
    const writable = await handle.createWritable();
    return {
      write: (chunk) => writable.write(toArrayBufferView(chunk)),
      close: () => writable.close(),
      abort: async () => {
        await writable.abort().catch(() => undefined);
        await removeFileIfEmpty();
      },
    };
  } catch {
    await removeFileIfEmpty().catch(() => undefined);
    throw new Error(
      "Your browser couldn't write to the file you chose. Try saving it somewhere else."
    );
  }
}

async function openStoredFileTarget(
  zipName: string,
  estimatedSize: number
): Promise<ZipTarget | undefined> {
  const directory = await getStorageDirectory();
  if (directory === undefined) {
    return undefined;
  }
  const fileName = `${StoredZipPrefix}${crypto.randomUUID()}.zip`;
  const removeFile = () =>
    directory.removeEntry(fileName).catch(() => undefined);
  try {
    await removeStoredZips();
    if (!(await hasStorageSpace(estimatedSize))) {
      await removeStoredZips(0);
      if (!(await hasStorageSpace(estimatedSize))) {
        return undefined;
      }
    }
    const handle = await directory.getFileHandle(fileName, { create: true });
    // Safari before version 26 throws here, as it can only write to OPFS from a worker
    const writable = await handle.createWritable();
    return {
      write: async (chunk) => {
        try {
          await writable.write(toArrayBufferView(chunk));
        } catch (error) {
          throw error instanceof DOMException &&
            error.name === "QuotaExceededError"
            ? new Error(ZipTooLargeMessage)
            : error;
        }
      },
      close: async () => {
        await writable.close();
        saveAs(await handle.getFile(), zipName);
      },
      abort: async () => {
        await writable.abort().catch(() => undefined);
        await removeFile();
      },
    };
  } catch {
    await removeFile();
    return undefined;
  }
}

function createMemoryTarget(zipName: string, estimatedSize: number): ZipTarget {
  if (estimatedSize > MaxMemoryZipSize) {
    throw new Error(ZipTooLargeMessage);
  }
  let chunks: Array<Uint8Array<ArrayBuffer>> = [];
  return {
    write: async (chunk) => {
      chunks.push(toArrayBufferView(chunk));
    },
    close: async () =>
      saveAs(new Blob(chunks, { type: "application/zip" }), zipName),
    abort: async () => {
      chunks = [];
    },
  };
}

/**
 * Remove the zips that previous downloads left in OPFS. By default, this keeps any which may still be downloading.
 * This never throws, as failing to clean up shouldn't get in the way of anything else.
 */
export async function removeStoredZips(
  minimumAgeMs: number = StoredZipLifetimeMs
): Promise<void> {
  const directory = await getStorageDirectory();
  if (directory === undefined) {
    return;
  }
  const removeIfExpired = async (name: string, handle: FileSystemHandle) => {
    if (
      name.startsWith(StoredZipPrefix) &&
      handle instanceof FileSystemFileHandle &&
      (await handle.getFile()).lastModified <= Date.now() - minimumAgeMs
    ) {
      await directory.removeEntry(name);
    }
  };
  try {
    const entries: Array<[string, FileSystemHandle]> = [];
    for await (const entry of directory.entries()) {
      entries.push(entry);
    }
    // the browser refuses to remove a zip which another tab is still writing to
    await Promise.allSettled(
      entries.map(([name, handle]) => removeIfExpired(name, handle))
    );
  } catch {}
}

async function hasStorageSpace(size: number): Promise<boolean> {
  const { quota = Infinity, usage = 0 } = await navigator.storage.estimate();
  return quota - usage >= size;
}

async function getStorageDirectory(): Promise<
  FileSystemDirectoryHandle | undefined
> {
  try {
    return await navigator.storage.getDirectory();
  } catch {
    // unsupported, or unavailable in private browsing
    return undefined;
  }
}

const toArrayBufferView = (chunk: Uint8Array): Uint8Array<ArrayBuffer> =>
  chunk.buffer instanceof ArrayBuffer
    ? new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength)
    : new Uint8Array(chunk);
