const StoredZipPrefix = "mpc-autofill-export-";
// The browser doesn't tell us when it has finished copying a stored ZIP.
const StoredZipLifetimeMs = 10 * 60 * 1000;

export const ZipTooLargeMessage =
  "Your browser can't save a ZIP this large. Try downloading individual files instead.";

export async function removeStoredZips(): Promise<void> {
  try {
    const directory = await navigator.storage.getDirectory();
    const expiredBefore = Date.now() - StoredZipLifetimeMs;
    for await (const [name, handle] of directory.entries()) {
      if (
        name.startsWith(StoredZipPrefix) &&
        handle instanceof FileSystemFileHandle
      ) {
        try {
          if ((await handle.getFile()).lastModified <= expiredBefore) {
            await directory.removeEntry(name);
          }
        } catch {
          // Another tab may be using the file or have already removed it.
        }
      }
    }
  } catch {
    // Storage may be unavailable in private browsing.
  }
}

export async function openZipTarget(estimatedSize: number) {
  await removeStoredZips();
  const directory = await navigator.storage.getDirectory();
  const { quota = Infinity, usage = 0 } = await navigator.storage.estimate();
  if (quota - usage < estimatedSize)
    throw new DOMException(ZipTooLargeMessage, "QuotaExceededError");

  const name = `${StoredZipPrefix}${crypto.randomUUID()}.zip`;
  const handle = await directory.getFileHandle(name, { create: true });
  const remove = () => directory.removeEntry(name).catch(() => undefined);
  try {
    const writable = await handle.createWritable();
    return { handle, writable, remove };
  } catch (error) {
    await remove();
    throw error;
  }
}

export type StoredZip = Awaited<ReturnType<typeof openZipTarget>>;
