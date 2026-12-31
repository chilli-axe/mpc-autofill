import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import worker from "../../src/";
import { GoogleDriveService } from "../../src/service/GoogleDriveService";
import { R2Service } from "../../src/service/R2Service";

const IncomingRequest = Request<unknown, IncomingRequestCfProperties>;
const SMALL_IMAGE_KEY = R2Service.getImageKey("google_drive", "small", "image-id");
const LARGE_IMAGE_KEY = R2Service.getImageKey("google_drive", "large", "image-id");

const readBody = async (body: Pick<Body, "arrayBuffer">) => new TextDecoder().decode(await body.arrayBuffer());

const fetchWorker = async (url: string, init?: RequestInit<IncomingRequestCfProperties>) => {
  const request = new IncomingRequest(url, init);
  const ctx = createExecutionContext();
  const response = await worker.fetch(request, env, ctx);
  await waitOnExecutionContext(ctx);
  return response;
};

describe("worker image routing", () => {
  beforeEach(async () => {
    vi.unstubAllGlobals();
    await env.thumbnails.delete(SMALL_IMAGE_KEY);
    await env.thumbnails.delete(LARGE_IMAGE_KEY);
  });

  it("responds with not found for unknown endpoints", async () => {
    const response = await fetchWorker("http://example.com/404");

    expect(response.status).toBe(404);
    expect(await response.text()).toBe("Unknown endpoint.");
  });

  it("rejects unsupported methods for image routes", async () => {
    const response = await fetchWorker("http://example.com/images/google_drive/small/image-id.jpg", { method: "POST" });

    expect(response.status).toBe(400);
    expect(await response.text()).toBe("Unsupported HTTP method.");
  });

  it("handles CORS preflight requests for image routes", async () => {
    const response = await fetchWorker("http://example.com/images/google_drive/small/image-id.jpg", {
      method: "OPTIONS",
      headers: {
        Origin: "https://mpcfill.com",
        "Access-Control-Request-Method": "GET",
        "Access-Control-Request-Headers": "X-Test-Header",
      },
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(response.headers.get("Access-Control-Allow-Headers")).toBe("X-Test-Header");
  });

  it("returns a bad request for malformed image URLs", async () => {
    const response = await fetchWorker("http://example.com/images/google_drive/medium/image-id.jpg");

    expect(response.status).toBe(400);
    expect(await response.text()).toBe("Malformed URL.");
  });

  it("proxies small thumbnails on cache misses and stores them in R2", async () => {
    const fetchMock = vi.fn(async () => new Response("fresh-small", { headers: { "content-length": "11" } }));
    vi.stubGlobal("fetch", fetchMock);
    const ctx = createExecutionContext();

    const response = await worker.fetch(
      new IncomingRequest("http://example.com/images/google_drive/small/image-id.jpg?jpgQuality=80"),
      env,
      ctx
    );

    expect(await response.text()).toBe("fresh-small");
    expect(fetchMock).toHaveBeenCalledWith("https://lh4.googleusercontent.com/d/image-id=h400-rj-l80");

    await waitOnExecutionContext(ctx);
    const cached = await env.thumbnails.get(SMALL_IMAGE_KEY);
    expect(cached ? await readBody(cached) : undefined).toBe("fresh-small");
  });

  it("serves cached thumbnails from R2 without fetching the source URL", async () => {
    await env.thumbnails.put(SMALL_IMAGE_KEY, "cached-small", { httpMetadata: { contentType: "image/jpg" } });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const response = await fetchWorker("http://example.com/images/google_drive/small/image-id.jpg");

    expect(fetchMock).not.toHaveBeenCalled();
    expect(await readBody(response)).toBe("cached-small");
    expect(response.headers.get("content-type")).toBe("image/jpg");
  });

  it("fetches full-size images directly with dpi and quality parameters", async () => {
    const fetchMock = vi.fn(async () => new Response("full-image"));
    vi.stubGlobal("fetch", fetchMock);

    const response = await fetchWorker("http://example.com/images/google_drive/full/image-id.jpg?dpi=600&jpgQuality=95");

    expect(await response.text()).toBe("full-image");
    expect(fetchMock).toHaveBeenCalledWith("https://lh4.googleusercontent.com/d/image-id=h2220-rj-l95");
  });

  it("throws for invalid dpi or JPG quality query parameters", async () => {
    await expect(fetchWorker("http://example.com/images/google_drive/full/image-id.jpg?dpi=0")).rejects.toThrow("invalid DPI 0");
    await expect(fetchWorker("http://example.com/images/google_drive/full/image-id.jpg?jpgQuality=101")).rejects.toThrow(
      "invalid JPG quality 101"
    );
  });
});

describe("public Drive files", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it("only exposes the name and checksum of an image", async () => {
    vi.spyOn(GoogleDriveService.prototype, "refreshAccessToken").mockImplementationOnce(async function (this: GoogleDriveService) {
      this.accessToken = "test";
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("png", { status: 206, headers: { "Content-Type": "image/png" } }))
      .mockResolvedValueOnce(Response.json({ name: "Simple Cube.png", sha256Checksum: "abc", owner: "private" }));
    vi.stubGlobal("fetch", fetchMock);
    const response = await fetchWorker("https://example.com/images/google_drive/metadata/image-id");
    expect(fetchMock.mock.calls[0]).toEqual([
      "https://drive.usercontent.google.com/download?export=download&id=image-id",
      {
        headers: { Range: "bytes=0-7" },
      },
    ]);
    expect(fetchMock.mock.calls[1]).toEqual([
      "https://www.googleapis.com/drive/v3/files/image-id?fields=name,sha256Checksum&supportsAllDrives=true",
      {
        headers: { Authorization: "Bearer test" },
        redirect: "manual",
      },
    ]);
    expect(await response.json()).toEqual({ name: "Simple Cube.png", sha256Checksum: "abc" });
  });

  it("streams original bytes without credentials or transformation parameters", async () => {
    const bytes = new Uint8Array([255, 216, 255, 0, 128, 255, 217]);
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      expect(url).toBe("https://drive.usercontent.google.com/download?export=download&id=image-id");
      expect(new Headers(init.headers).has("Authorization")).toBe(false);
      return new Response(bytes, { headers: { "Content-Type": "image/jpeg" } });
    });
    const response = await fetchWorker("https://example.com/images/google_drive/original/image-id?dpi=400");
    expect(response.headers.get("Cache-Control")).toBe("no-transform");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
  });

  it.each(["metadata", "original"])("rejects invalid %s IDs, unavailable files and non-images", async (route) => {
    const endpoint = "https://example.com/images/google_drive/" + route + "/";
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("upstream error", { status: 404 }))
      .mockResolvedValueOnce(Response.json({ mimeType: "text/plain" }));
    vi.stubGlobal("fetch", fetchMock);
    expect((await fetchWorker(endpoint + "bad/id")).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
    const missing = await fetchWorker(endpoint + "missing");
    expect(missing.status).toBe(404);
    expect(await missing.text()).toBe("");
    expect((await fetchWorker(endpoint + "document")).status).toBe(415);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
