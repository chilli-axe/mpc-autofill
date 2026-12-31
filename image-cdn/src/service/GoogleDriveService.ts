import { NonRetryableError } from "cloudflare:workflows";

const IMAGES_PER_GOOGLE_DRIVE_BATCH_CALL = 100;
let metadataToken: { value: string; expires: number } | undefined;

export class GoogleDriveService {
  env: Env;
  accessToken: string | undefined;
  private tokenExpiry = 0;

  constructor(env: Env) {
    this.env = env;
    this.accessToken = undefined;
  }

  async getPublicImage(id: string, metadata: boolean): Promise<Response> {
    const { success } = await this.env.GOOGLE_DRIVE_RATE_LIMITER.limit({ key: "global-google-drive-rate-limit" });
    if (!success) return new Response(null, { status: 429 });

    // Prove anonymous download access before consulting the workflow account for metadata.
    const url = `https://drive.usercontent.google.com/download?export=download&id=${id}`;
    const image = await fetch(url, metadata ? { headers: { Range: "bytes=0-7" } } : {});
    if (!image.ok) return new Response(null, { status: image.status });
    const type = image.headers.get("Content-Type")?.split(";")[0];
    if (type !== "image/png" && type !== "image/jpeg") return new Response(null, { status: 415 });
    if (metadata) {
      await image.body?.cancel();
      return this.getImageMetadata(id);
    }
    return new Response(image.body, {
      headers: { "Content-Type": type, "Cache-Control": "no-transform", "X-Content-Type-Options": "nosniff" },
    });
  }

  private async getImageMetadata(id: string): Promise<Response> {
    if (!metadataToken || Date.now() >= metadataToken.expires) {
      await this.refreshAccessToken(this.env);
      if (!this.accessToken) return new Response(null, { status: 502 });
      metadataToken = { value: this.accessToken, expires: this.tokenExpiry };
    }
    const response = await fetch(`https://www.googleapis.com/drive/v3/files/${id}?fields=name,sha256Checksum&supportsAllDrives=true`, {
      headers: { Authorization: `Bearer ${metadataToken.value}` },
      redirect: "manual",
    });
    if (response.status === 401) metadataToken = undefined;
    if (!response.ok) return new Response(null, { status: response.status });
    const { name, sha256Checksum } = await response.json<{ name: string; sha256Checksum?: string }>();
    return Response.json({ name, sha256Checksum });
  }

  async delay(ms: number) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async executeCall(url: string, body: URLSearchParams | string, auth: boolean, multipartBoundary?: string) {
    const MAX_RETRIES = 5;

    if (auth && this.accessToken === undefined) {
      throw new Error("Attempted to execute authenticated Google Drive API call but accessToken is undefined");
    }

    const headers = {
      ...(auth ? { Authorization: `Bearer ${this.accessToken}` } : {}),
      ...(multipartBoundary ? { "Content-Type": `multipart/mixed; boundary=${multipartBoundary}` } : {}),
    };

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      const { success } = await this.env.GOOGLE_DRIVE_RATE_LIMITER.limit({ key: "global-google-drive-rate-limit" });

      // https://developers.google.com/workspace/drive/api/guides/limits#example-algorithm
      const delay = 2 ** attempt + 1000 * Math.random();

      if (success) {
        const response = await fetch(url, { headers, method: "POST", body: body });

        // fallback in case we get rate limited by gdrive. but ideally this case is caught by cloudflare rate limiting for us.
        if (response.status === 429 && attempt < MAX_RETRIES) {
          await this.delay(delay);
          continue;
        }

        if (!response.ok) {
          throw new Error(`Google Drive API error: ${response.status} ${response.statusText}`);
        }
        return response;
      } else {
        // cloudflare detected we've broken our rate limit for gdrive, back off and try again
        await this.delay(delay);
      }
    }

    throw new Error("Google Drive API error: 429 Too Many Requests");
  }

  async refreshAccessToken(env: Env): Promise<void> {
    if (this.accessToken !== undefined) {
      return;
    }

    if ((env.GOOGLE_CLIENT_ID ?? "") === "") {
      throw new NonRetryableError("GOOGLE_CLIENT_ID not defined!");
    }
    if ((env.GOOGLE_CLIENT_SECRET ?? "") === "") {
      throw new NonRetryableError("GOOGLE_CLIENT_SECRET not defined!");
    }
    if ((env.GOOGLE_REFRESH_TOKEN ?? "") === "") {
      throw new NonRetryableError("GOOGLE_REFRESH_TOKEN not defined!");
    }

    const tokenResponse = await this.executeCall(
      "https://www.googleapis.com/oauth2/v4/token",
      new URLSearchParams({
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
        refresh_token: env.GOOGLE_REFRESH_TOKEN,
        grant_type: "refresh_token",
      }),
      false
    );

    const tokenData: { access_token?: string; expires_in?: number } = await tokenResponse.json();
    if (tokenData?.access_token == null) {
      console.warn("Failed to retrieve Google Drive access token", tokenData);
    }

    this.accessToken = tokenData?.access_token;
    this.tokenExpiry = Date.now() + ((tokenData?.expires_in ?? 0) - 60) * 1000;
  }

  // Returns Date for found files, null for 404, absent entry for unexpected errors.
  async getModifiedTimes(identifiers: string[]): Promise<Map<string, Date | null>> {
    if (this.accessToken === undefined) {
      throw new Error("GoogleDrive accessToken undefined");
    }
    if (identifiers.length === 0) {
      return new Map();
    }

    const boundary = `batch_${crypto.randomUUID().replace(/-/g, "")}`;
    const bodyParts = identifiers.map(
      (id) =>
        `--${boundary}\r\nContent-Type: application/http\r\nContent-ID: <${id}>\r\n\r\nGET /drive/v3/files/${encodeURIComponent(
          id
        )}?fields=modifiedTime\r\n`
    );
    const body = bodyParts.join("\r\n") + `\r\n--${boundary}--`;

    const response = await this.executeCall("https://www.googleapis.com/batch/drive/v3", body, true, boundary);

    const responseText = await response.text();
    const contentType = response.headers.get("Content-Type") ?? "";
    const boundaryMatch = contentType.match(/boundary=["']?([^"';,\s]+)["']?/);
    if (!boundaryMatch) {
      throw new Error(`Could not parse batch response boundary from: ${contentType}`);
    }
    const responseBoundary = boundaryMatch[1];

    return GoogleDriveService.parseBatchModifiedTimesResponse(responseText, responseBoundary);
  }

  async getBatchModifiedTimes(identifiers: string[]): Promise<Map<string, Date | null>> {
    const chunks: string[][] = [];
    for (let i = 0; i < identifiers.length; i += IMAGES_PER_GOOGLE_DRIVE_BATCH_CALL) {
      chunks.push(identifiers.slice(i, i + IMAGES_PER_GOOGLE_DRIVE_BATCH_CALL));
    }
    const result = new Map<string, Date | null>();
    for (const chunk of chunks) {
      const chunkResult = await this.getModifiedTimes(chunk);
      for (const [k, v] of chunkResult) {
        result.set(k, v);
      }
    }
    return result;
  }

  static parseBatchModifiedTimesResponse(responseText: string, boundary: string): Map<string, Date | null> {
    const result = new Map<string, Date | null>();
    for (const part of responseText.split(`--${boundary}`)) {
      const contentIdMatch = part.match(/Content-ID:\s*<response-([^>]+)>/i);
      if (!contentIdMatch) continue;
      const id = contentIdMatch[1];

      const statusMatch = part.match(/HTTP\/[\d.]+ (\d+)/);
      if (!statusMatch) continue;
      const status = parseInt(statusMatch[1], 10);

      if (status === 404) {
        result.set(id, null);
      } else if (status === 200) {
        const jsonStart = part.indexOf("{");
        const jsonEnd = part.lastIndexOf("}");
        if (jsonStart !== -1 && jsonEnd !== -1) {
          try {
            const data = JSON.parse(part.slice(jsonStart, jsonEnd + 1)) as { modifiedTime?: string };
            if (data.modifiedTime) {
              result.set(id, new Date(data.modifiedTime));
            }
          } catch (err) {
            console.warn(`Failed to parse modifiedTime JSON for ${id}`, err);
          }
        }
      } else if (status === 403) {
        // gdrive rate limit exceeded, terminate the workflow
        console.warn(`Request for modifiedTime resulted in response status ${status}, likely exceeded rate limit`, part);
        throw new NonRetryableError("Exceeded Google Drive rate limit", part);
      } else {
        console.warn(`Request for modifiedTime resulted in unknown response status ${status}`, part);
      }
    }
    return result;
  }

  static getLH4Params(height: number | undefined, jpgQuality: number): string {
    // https://gist.github.com/Sauerstoffdioxid/2a0206da9f44dde1fdfce290f38d2703
    const params = [...(height !== undefined ? [`h${height}`] : []), ...(jpgQuality < 100 ? ["rj", `l${jpgQuality}`] : [])];
    return params.length > 0 ? `=${params.join("-")}` : "";
  }

  static getImageURL(imageIdentifier: string, height: number | undefined, jpgQuality: number): string {
    return `https://lh4.googleusercontent.com/d/${imageIdentifier}${this.getLH4Params(height, jpgQuality)}`;
  }
}
