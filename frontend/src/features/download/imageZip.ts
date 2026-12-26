import { Zip, ZipPassThrough } from "fflate";

import { ZipTarget } from "@/features/download/zipTargets";

const MaxConcurrentFetches = 10;

export interface ZipImage {
  fileName: string;
  url: string | undefined;
}

interface WriteImageZipOptions {
  signal: AbortSignal;
  onProgress: (completed: number) => void;
}

export const sanitiseFileName = (fileName: string): string =>
  fileName.replace(/[\\/:*?"<>|\p{Cc}]/gu, "_").trim();

/**
 * Download `images` into a zip which is written to `target` as each image arrives.
 * Returns the images which couldn't be downloaded. If that's all of them, the zip is discarded.
 */
export async function writeImageZip(
  target: ZipTarget,
  images: Array<ZipImage>,
  { signal, onProgress }: WriteImageZipOptions
): Promise<Array<ZipImage>> {
  let pendingWrites = Promise.resolve();
  const zip = new Zip((error, chunk) => {
    pendingWrites = pendingWrites.then(() => {
      if (error) {
        throw error;
      }
      return target.write(chunk);
    });
  });

  const failedImages: Array<ZipImage> = [];
  const fetches = images
    .slice(0, MaxConcurrentFetches)
    .map((image) => fetchImage(image, signal));
  try {
    for (const [index, image] of images.entries()) {
      const contents = await fetches.shift();
      signal.throwIfAborted();
      if (contents) {
        // images are already compressed, so there's nothing to gain from compressing them again
        const entry = new ZipPassThrough(sanitiseFileName(image.fileName));
        zip.add(entry);
        entry.push(contents, true);
        await pendingWrites;
      } else {
        failedImages.push(image);
      }
      onProgress(index + 1);

      const nextImage = images[index + MaxConcurrentFetches];
      if (nextImage !== undefined) {
        fetches.push(fetchImage(nextImage, signal));
      }
    }
    signal.throwIfAborted();
    if (failedImages.length === images.length) {
      await target.abort();
    } else {
      zip.end();
      await pendingWrites;
      await target.close();
    }
    return failedImages;
  } catch (error) {
    await target.abort();
    throw error;
  }
}

async function fetchImage(
  { url }: ZipImage,
  signal: AbortSignal
): Promise<Uint8Array | null> {
  if (url === undefined) {
    return null;
  }
  try {
    const response = await fetch(url, { signal });
    return response.ok ? new Uint8Array(await response.arrayBuffer()) : null;
  } catch {
    return null;
  }
}
