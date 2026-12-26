import { Zip, ZipPassThrough } from "fflate";

import { MaxConcurrentDownloads } from "@/features/download/downloadQueue";
import { fetchImage } from "@/features/download/imageDownload";

export interface ZipImage {
  fileName: string;
  url: string | undefined;
}

interface WriteImageZipOptions {
  runTask: <T>(task: () => Promise<T>) => Promise<T>;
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
  target: Pick<FileSystemWritableFileStream, "write" | "close" | "abort">,
  images: Array<ZipImage>,
  { signal, onProgress, runTask }: WriteImageZipOptions
): Promise<Array<ZipImage>> {
  let pendingWrites = Promise.resolve();
  const zip = new Zip((error, chunk) => {
    pendingWrites = pendingWrites.then(() => {
      if (error) {
        throw error;
      }
      return target.write(
        chunk.buffer instanceof ArrayBuffer
          ? new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength)
          : new Uint8Array(chunk)
      );
    });
  });

  const failedImages: Array<ZipImage> = [];
  const schedule = (image: ZipImage) =>
    runTask(async () => {
      const response = await fetchImage(image.url, signal);
      return response.arrayBuffer();
    }).catch(() => null);
  const fetches = images.slice(0, MaxConcurrentDownloads).map(schedule);
  try {
    for (const [index, image] of images.entries()) {
      const contents = await fetches.shift();
      signal.throwIfAborted();
      if (contents) {
        // images are already compressed, so there's nothing to gain from compressing them again
        const entry = new ZipPassThrough(sanitiseFileName(image.fileName));
        zip.add(entry);
        entry.push(new Uint8Array(contents), true);
        await pendingWrites;
      } else {
        failedImages.push(image);
      }
      onProgress(index + 1);

      const nextImage = images[index + MaxConcurrentDownloads];
      if (nextImage !== undefined) {
        fetches.push(schedule(nextImage));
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
    await target.abort().catch(() => undefined);
    throw error;
  }
}
