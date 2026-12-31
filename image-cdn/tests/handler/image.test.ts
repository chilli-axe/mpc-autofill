import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import worker from "../../src/";

const IncomingRequest = Request<unknown, IncomingRequestCfProperties>;
const SMALL_IMAGE_KEY = "image-id-small-google_drive";
const LARGE_IMAGE_KEY = "image-id-large-google_drive";

const readBody = async (body: Pick<Body, "arrayBuffer">) => new TextDecoder().decode(await body.arrayBuffer());

const fetchWorker = async (url: string, init?: RequestInit<IncomingRequestCfProperties>, bindings: Env = env) => {
  const request = new IncomingRequest(url, init);
  const ctx = createExecutionContext();
  const response = await worker.fetch(request, bindings, ctx);
  await waitOnExecutionContext(ctx);
  return response;
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("worker image routing", () => {
  beforeEach(async () => {
    vi.unstubAllGlobals();
    await env.thumbnails.delete(SMALL_IMAGE_KEY);
    await env.thumbnails.delete(LARGE_IMAGE_KEY);
  });

  it("proxies small thumbnails on cache misses and stores them in R2", async () => {
    // arrange
    const fetchMock = vi.fn(async () => new Response("fresh-small", { headers: { "content-length": "11" } }));
    vi.stubGlobal("fetch", fetchMock);

    // act
    const response = await fetchWorker("http://example.com/images/google_drive/small/image-id.jpg?jpgQuality=80");

    // assert
    expect(await response.text()).toBe("fresh-small");
    expect(fetchMock).toHaveBeenCalledWith("https://lh4.googleusercontent.com/d/image-id=h400-rj-l80");

    const cached = await env.thumbnails.get(SMALL_IMAGE_KEY);
    expect(cached ? await readBody(cached) : undefined).toBe("fresh-small");
    expect(cached?.httpMetadata?.contentType).toBe("image/jpg");
  });

  it.each([
    ["small", "", "h400"],
    ["small", "?jpgQuality=80", "h400-rj-l80"],
    ["large", "", "h800"],
    ["large", "?jpgQuality=85", "h800-rj-l85"],
  ])("fetches and caches %s thumbnails with query %s", async (size, query, transform) => {
    // arrange
    const fetchMock = vi.fn(async () => new Response("image", { headers: { "content-length": "5" } }));
    vi.stubGlobal("fetch", fetchMock);

    // act
    const response = await fetchWorker(`https://example.com/images/google_drive/${size}/image-id.jpg${query}`);

    // assert
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(await response.text()).toBe("image");
    expect(fetchMock).toHaveBeenCalledWith(`https://lh4.googleusercontent.com/d/image-id=${transform}`);
    const cached = await env.thumbnails.get(`image-id-${size}-google_drive`);
    expect(cached && (await readBody(cached))).toBe("image");
    expect(cached?.httpMetadata?.contentType).toBe("image/jpg");
  });

  it("does not overwrite a thumbnail cached by another request after a miss", async () => {
    // arrange
    vi.spyOn(env.thumbnails, "get").mockImplementationOnce(async () => {
      await env.thumbnails.put(SMALL_IMAGE_KEY, "already cached");
      return null;
    });
    const fetchMock = vi.fn(async () => new Response("proxy", { headers: { "content-length": "5" } }));
    vi.stubGlobal("fetch", fetchMock);

    // act
    const response = await fetchWorker("https://example.com/images/google_drive/small/image-id.jpg");

    // assert
    expect(await response.text()).toBe("proxy");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const stored = await env.thumbnails.get(SMALL_IMAGE_KEY);
    expect(stored && (await readBody(stored))).toBe("already cached");
  });

  it("serves a thumbnail without caching it when the source omits content length", async () => {
    // arrange
    vi.stubGlobal("fetch", async () => new Response("image"));

    // act
    const response = await fetchWorker("https://example.com/images/google_drive/small/image-id.jpg");

    // assert
    expect(await response.text()).toBe("image");
    expect(await env.thumbnails.head(SMALL_IMAGE_KEY)).toBeNull();
  });

  it("caches a large thumbnail at the requested quality and ignores valid DPI", async () => {
    // arrange
    const fetchMock = vi.fn(
      async () => new Response("large", { headers: { "content-length": "5", "Access-Control-Allow-Origin": "https://upstream.example" } })
    );
    vi.stubGlobal("fetch", fetchMock);
    const url = "https://example.com/images/google_drive/large/image-id.jpg";
    const headers = { Origin: "https://mpcfill.com" };

    // act
    const miss = await fetchWorker(url + "?dpi=600&jpgQuality=70", { headers });

    // assert
    expect(await miss.text()).toBe("large");
    expect(miss.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenCalledWith("https://lh4.googleusercontent.com/d/image-id=h800-rj-l70");
    expect(await env.thumbnails.head(LARGE_IMAGE_KEY)).not.toBeNull();
    expect(await env.thumbnails.head(SMALL_IMAGE_KEY)).toBeNull();
  });

  it("reuses a cached large thumbnail across quality settings", async () => {
    // arrange
    const fetchMock = vi.fn(async () => new Response("large", { headers: { "content-length": "5" } }));
    vi.stubGlobal("fetch", fetchMock);
    const url = "https://example.com/images/google_drive/large/image-id.jpg";
    const headers = { Origin: "https://mpcfill.com" };
    await fetchWorker(url + "?dpi=600&jpgQuality=70", { headers });
    fetchMock.mockClear();

    // act
    const hit = await fetchWorker(url + "?jpgQuality=100", { headers });

    // assert
    expect(await readBody(hit)).toBe("large");
    expect(hit.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["small", "full"])("passes through upstream errors for %s images without caching them", async (size) => {
    // arrange
    vi.stubGlobal("fetch", async () => new Response("unavailable", { status: 503, headers: { "Retry-After": "10" } }));

    // act
    const response = await fetchWorker(`https://example.com/images/google_drive/${size}/image-id.jpg`);

    // assert
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(response.status).toBe(503);
    expect(response.headers.get("Retry-After")).toBe("10");
    expect(await response.text()).toBe("unavailable");
    expect(await env.thumbnails.head(`image-id-${size}-google_drive`)).toBeNull();
  });

  it("serves cached thumbnails from R2 without fetching the source URL", async () => {
    // arrange
    await env.thumbnails.put(SMALL_IMAGE_KEY, "cached-small", { httpMetadata: { contentType: "image/jpg" } });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    // act
    const response = await fetchWorker("http://example.com/images/google_drive/small/image-id.jpg");

    // assert
    expect(fetchMock).not.toHaveBeenCalled();
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(await readBody(response)).toBe("cached-small");
    expect(response.headers.get("content-type")).toBe("image/jpg");
  });

  it.each(["path/id", "path%2Fid"])("preserves the raw transformed image identifier %s", async (id) => {
    // arrange
    const fetchMock = vi.fn(async () => new Response("image"));
    vi.stubGlobal("fetch", fetchMock);

    // act
    await fetchWorker(`https://example.com/images/google_drive/full/${id}.jpg`);

    // assert
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(`https://lh4.googleusercontent.com/d/${id}`);
  });

  it("fetches full-size images directly with dpi and quality parameters", async () => {
    // arrange
    const fetchMock = vi.fn(async () => new Response("full-image"));
    vi.stubGlobal("fetch", fetchMock);

    // act
    const response = await fetchWorker("http://example.com/images/google_drive/full/image-id.jpg?dpi=600&jpgQuality=95");

    // assert
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(await response.text()).toBe("full-image");
    expect(fetchMock).toHaveBeenCalledWith("https://lh4.googleusercontent.com/d/image-id=h2220-rj-l95");
  });

  it.each([
    ["", ""],
    ["?dpi=&jpgQuality=", ""],
    ["?jpgQuality=100", ""],
    ["?dpi=300", "=h1110"],
    ["?dpi=1&jpgQuality=1", "=h3.7-rj-l1"],
    ["?dpi=1500&jpgQuality=100", "=h5550"],
    ["?dpi=300px&jpgQuality=95.5", "=h1110-rj-l95"],
    ["?jpgQuality=80&jpgQuality=90", "=rj-l80"],
  ])("fetches full images with query %s", async (query, suffix) => {
    // arrange
    const fetchMock = vi.fn(async () => new Response("image"));
    vi.stubGlobal("fetch", fetchMock);

    // act
    await fetchWorker("https://example.com/images/google_drive/full/image-id.jpg" + query);

    // assert
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith("https://lh4.googleusercontent.com/d/image-id" + suffix);
    expect(await env.thumbnails.head("image-id-full-google_drive")).toBeNull();
  });

  it.each([
    ["full/id.jpg?dpi=0", "invalid DPI 0"],
    ["full/id.jpg?dpi=1501", "invalid DPI 1501"],
    ["full/id.jpg?dpi=abc", "invalid DPI abc"],
    ["small/id.jpg?dpi=-1", "invalid DPI -1"],
    ["large/id.jpg?jpgQuality=0", "invalid JPG quality 0"],
    ["full/id.jpg?jpgQuality=101", "invalid JPG quality 101"],
    ["unknown?dpi=0", "invalid DPI 0"],
  ])("throws before fetching %s", async (path, error) => {
    // arrange
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    // act
    const result = fetchWorker("https://example.com/images/google_drive/" + path);

    // assert
    await expect(result).rejects.toThrow(error);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("public Drive files", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  const publicImage = () => new Response("png", { status: 206, headers: { "Content-Type": "image/png; charset=binary" } });
  const metadataURL = "https://example.com/images/google_drive/metadata/image-id";

  it("only exposes the name and checksum of an image", async () => {
    // arrange
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(publicImage())
      .mockResolvedValueOnce(Response.json({ access_token: "test" }))
      .mockResolvedValueOnce(Response.json({ name: "Simple Cube.png", sha256Checksum: "abc", owner: "private" }));
    vi.stubGlobal("fetch", fetchMock);

    // act
    const response = await fetchWorker(metadataURL);

    // assert
    expect(fetchMock.mock.calls[0]).toEqual([
      "https://drive.usercontent.google.com/download?export=download&id=image-id",
      {
        headers: { Range: "bytes=0-7" },
      },
    ]);
    expect(fetchMock.mock.calls[2]).toEqual([
      "https://www.googleapis.com/drive/v3/files/image-id?fields=name,sha256Checksum&supportsAllDrives=true",
      {
        headers: { Authorization: "Bearer test" },
        redirect: "manual",
      },
    ]);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(await response.json()).toEqual({ name: "Simple Cube.png", sha256Checksum: "abc" });
  });

  it.each(["metadata", "original"])("rate limits %s before contacting Drive", async (route) => {
    // arrange
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    // act
    const response = await fetchWorker(
      `https://example.com/images/google_drive/${route}/id`,
      {},
      {
        ...env,
        GOOGLE_DRIVE_RATE_LIMITER: { limit: async () => ({ success: false }) },
      }
    );

    // assert
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(response.status).toBe(429);
    expect(await response.text()).toBe("");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REFRESH_TOKEN"])(
    "stops before authentication when %s is missing",
    async (secret) => {
      // arrange
      const fetchMock = vi.fn().mockResolvedValueOnce(publicImage());
      vi.stubGlobal("fetch", fetchMock);

      // act
      const result = fetchWorker(metadataURL, {}, { ...env, [secret]: "" });

      // assert
      await expect(result).rejects.toThrow(`${secret} not defined!`);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  );

  it("retries token acquisition when Google rate limits the first request", async () => {
    // arrange
    vi.spyOn(Math, "random").mockReturnValue(0);
    const delay = vi.spyOn(globalThis, "setTimeout");
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(publicImage())
      .mockResolvedValueOnce(new Response(null, { status: 429 }))
      .mockResolvedValueOnce(Response.json({ access_token: "token" }))
      .mockResolvedValueOnce(Response.json({ name: "image.png" }));
    vi.stubGlobal("fetch", fetchMock);

    // act
    const response = await fetchWorker(metadataURL);

    // assert
    expect(delay).toHaveBeenCalledTimes(1);
    expect(await response.json()).toEqual({ name: "image.png" });
    expect(fetchMock.mock.calls.map(([url]) => url).slice(1, 3)).toEqual([
      "https://www.googleapis.com/oauth2/v4/token",
      "https://www.googleapis.com/oauth2/v4/token",
    ]);
  });

  it("retries a locally throttled token request before contacting Google", async () => {
    // arrange
    vi.spyOn(Math, "random").mockReturnValue(0);
    const delay = vi.spyOn(globalThis, "setTimeout");
    const limit = vi
      .fn()
      .mockResolvedValueOnce({ success: true })
      .mockResolvedValueOnce({ success: false })
      .mockResolvedValue({ success: true });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(publicImage())
      .mockResolvedValueOnce(Response.json({ access_token: "token" }))
      .mockResolvedValueOnce(Response.json({ name: "image.png" }));
    vi.stubGlobal("fetch", fetchMock);

    // act
    const response = await fetchWorker(metadataURL, {}, { ...env, GOOGLE_DRIVE_RATE_LIMITER: { limit } });

    // assert
    expect(delay).toHaveBeenCalledTimes(1);
    expect(await response.json()).toEqual({ name: "image.png" });
    expect(limit).toHaveBeenCalledTimes(3);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("stops after six locally throttled token attempts", async () => {
    // arrange
    vi.spyOn(Math, "random").mockReturnValue(0);
    const delay = vi.spyOn(globalThis, "setTimeout");
    const limit = vi.fn().mockResolvedValueOnce({ success: true }).mockResolvedValue({ success: false });
    const fetchMock = vi.fn().mockResolvedValueOnce(publicImage());
    vi.stubGlobal("fetch", fetchMock);

    // act
    const result = fetchWorker(metadataURL, {}, { ...env, GOOGLE_DRIVE_RATE_LIMITER: { limit } });

    // assert
    await expect(result).rejects.toThrow("Google Drive API error: 429 Too Many Requests");
    expect(delay).toHaveBeenCalledTimes(6);
    expect(limit).toHaveBeenCalledTimes(7);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("returns 502 when the token response has no access token", async () => {
    // arrange
    const fetchMock = vi.fn().mockResolvedValueOnce(publicImage()).mockResolvedValueOnce(Response.json({}));
    vi.stubGlobal("fetch", fetchMock);

    // act
    const response = await fetchWorker(metadataURL);

    // assert
    expect(response.status).toBe(502);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("rechecks public access even with a cached token and discards the token on 401", async () => {
    // arrange
    const download = vi
      .fn()
      .mockImplementationOnce(publicImage)
      .mockResolvedValueOnce(new Response("private", { status: 403 }))
      .mockImplementation(publicImage);
    const token = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ access_token: "first", expires_in: 3600 }))
      .mockResolvedValueOnce(Response.json({ access_token: "second" }));
    const metadata = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ name: "first.png" }))
      .mockResolvedValueOnce(new Response("expired", { status: 401 }))
      .mockResolvedValueOnce(Response.json({ name: "second.png" }));
    vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
      if (url.startsWith("https://drive.usercontent.google.com/")) return download();
      if (url === "https://www.googleapis.com/oauth2/v4/token") return token();
      return metadata(new Headers(init.headers).get("Authorization"));
    });

    // act
    const first = await fetchWorker(metadataURL);
    const denied = await fetchWorker(metadataURL);
    const metadataCallsAfterDenial = metadata.mock.calls.length;
    const expired = await fetchWorker(metadataURL);
    const tokenCallsBeforeRetry = token.mock.calls.length;
    const retry = await fetchWorker(metadataURL);

    // assert
    expect(await first.json()).toEqual({ name: "first.png" });
    expect(denied.status).toBe(403);
    expect(metadataCallsAfterDenial).toBe(1);
    expect(expired.status).toBe(401);
    expect(await expired.text()).toBe("");
    expect(tokenCallsBeforeRetry).toBe(1);
    expect(await retry.json()).toEqual({ name: "second.png" });
    expect(metadata.mock.calls).toEqual([["Bearer first"], ["Bearer first"], ["Bearer second"]]);
  });

  it("streams original bytes without credentials or transformation parameters", async () => {
    // arrange
    const bytes = new Uint8Array([255, 216, 255, 0, 128, 255, 217]);
    const fetchMock = vi.fn().mockResolvedValue(new Response(bytes, { headers: { "Content-Type": "image/jpeg" } }));
    vi.stubGlobal("fetch", fetchMock);

    // act
    const response = await fetchWorker("https://example.com/images/google_drive/original/image-id?dpi=400");

    // assert
    expect(fetchMock.mock.calls[0][0]).toBe("https://drive.usercontent.google.com/download?export=download&id=image-id");
    expect(new Headers(fetchMock.mock.calls[0][1].headers).has("Authorization")).toBe(false);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(response.headers.get("Content-Type")).toBe("image/jpeg");
    expect(response.headers.get("Cache-Control")).toBe("no-transform");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
  });

  it.each([
    ["metadata", "bad/id"],
    ["original", "bad/id"],
    ["metadata", "%61"],
    ["original", "%61"],
  ])("rejects the invalid %s identifier %s before fetching", async (route, id) => {
    // arrange
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    // act
    const response = await fetchWorker(`https://example.com/images/google_drive/${route}/${id}`);

    // assert
    expect(response.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["metadata", "original"])("hides the upstream error body for missing %s files", async (route) => {
    // arrange
    const fetchMock = vi.fn().mockResolvedValue(new Response("upstream error", { status: 404 }));
    vi.stubGlobal("fetch", fetchMock);

    // act
    const response = await fetchWorker(`https://example.com/images/google_drive/${route}/missing`);

    // assert
    expect(response.status).toBe(404);
    expect(await response.text()).toBe("");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each(["metadata", "original"])("rejects non-images on the %s route", async (route) => {
    // arrange
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ mimeType: "text/plain" }));
    vi.stubGlobal("fetch", fetchMock);

    // act
    const response = await fetchWorker(`https://example.com/images/google_drive/${route}/document`);

    // assert
    expect(response.status).toBe(415);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
