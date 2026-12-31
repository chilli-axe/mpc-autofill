import { getThumbnailKey, getThumbnailURL, Thumbnail } from "../thumbnail";

export class ThumbnailService {
  constructor(private readonly bucket: R2Bucket) {}

  async getThumbnail(ctx: Pick<ExecutionContext, "waitUntil">, thumbnail: Thumbnail, jpgQuality: number): Promise<Response> {
    const key = getThumbnailKey(thumbnail);
    const object = await this.bucket.get(key);
    if (!object) {
      console.log(`Proxying request to ${key} & caching in background`);
      ctx.waitUntil(this.putImage(thumbnail, jpgQuality));
      return fetch(getThumbnailURL(thumbnail, jpgQuality));
    }

    const headers = new Headers();
    object.writeHttpMetadata(headers);
    return new Response(await object.arrayBuffer(), { headers });
  }

  async putImage(thumbnail: Thumbnail, jpgQuality: number, resync = false): Promise<void> {
    const key = getThumbnailKey(thumbnail);
    const existing = await this.bucket.head(key);
    if (existing && !resync) return;

    const url = getThumbnailURL(thumbnail, jpgQuality);
    try {
      const response = await fetch(url);
      if (!response.ok || !response.body || !response.headers.has("content-length")) {
        console.log(`Attempted to fetch image for PUT but was unsuccessful: ${url}`, response);
        return;
      }
      if (existing) await this.bucket.delete(key);
      await this.bucket.put(key, response.body, { httpMetadata: { ...response.headers, contentType: "image/jpg" } });
    } catch (error) {
      console.error(error);
    }
  }
}
