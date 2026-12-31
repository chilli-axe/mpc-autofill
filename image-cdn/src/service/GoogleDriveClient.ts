import { z } from "zod";

import { buildModifiedTimesRequest, readModifiedTimesResponse } from "./driveBatch";

const IMAGES_PER_GOOGLE_DRIVE_BATCH_CALL = 100;

const credentialsSchema = z.object({
  GOOGLE_CLIENT_ID: z.string().min(1),
  GOOGLE_CLIENT_SECRET: z.string().min(1),
  GOOGLE_REFRESH_TOKEN: z.string().min(1),
});

export class DriveConfigurationError extends Error {}

let metadataToken: { value: string; expires: number } | undefined;

export class GoogleDriveClient {
  accessToken: string | undefined;
  private tokenExpiry = 0;

  constructor(private readonly env: Env) {}

  private checkRateLimit() {
    return this.env.GOOGLE_DRIVE_RATE_LIMITER.limit({ key: "global-google-drive-rate-limit" });
  }

  async fetchPublicFile(id: string, init: RequestInit) {
    const { success } = await this.checkRateLimit();
    if (!success) return;
    return fetch(`https://drive.usercontent.google.com/download?export=download&id=${id}`, init);
  }

  async fetchMetadata(id: string) {
    if (!metadataToken || Date.now() >= metadataToken.expires) {
      await this.refreshAccessToken();
      if (!this.accessToken) return;
      metadataToken = { value: this.accessToken, expires: this.tokenExpiry };
    }
    const response = await fetch(`https://www.googleapis.com/drive/v3/files/${id}?fields=name,sha256Checksum&supportsAllDrives=true`, {
      headers: { Authorization: `Bearer ${metadataToken.value}` },
      redirect: "manual",
    });
    if (response.status === 401) metadataToken = undefined;
    return response;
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
      const { success } = await this.checkRateLimit();

      // https://developers.google.com/workspace/drive/api/guides/limits#example-algorithm
      const delay = 2 ** attempt + 1000 * Math.random();

      if (!success) {
        await this.delay(delay);
        continue;
      }

      const response = await fetch(url, { headers, method: "POST", body });
      if (response.status === 429 && attempt < MAX_RETRIES) {
        await this.delay(delay);
        continue;
      }
      if (!response.ok) throw new Error(`Google Drive API error: ${response.status} ${response.statusText}`);
      return response;
    }

    throw new Error("Google Drive API error: 429 Too Many Requests");
  }

  async refreshAccessToken(): Promise<void> {
    if (this.accessToken !== undefined) {
      return;
    }

    const credentials = credentialsSchema.safeParse(this.env);
    if (!credentials.success) throw new DriveConfigurationError(`${String(credentials.error.issues[0].path[0])} not defined!`);
    const env = credentials.data;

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

    const tokenData = await tokenResponse.json<{ access_token?: string; expires_in?: number }>();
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

    const { body, boundary } = buildModifiedTimesRequest(identifiers);
    const response = await this.executeCall("https://www.googleapis.com/batch/drive/v3", body, true, boundary);

    return readModifiedTimesResponse(response);
  }

  async getBatchModifiedTimes(identifiers: string[]): Promise<Map<string, Date | null>> {
    const result = new Map<string, Date | null>();
    for (let i = 0; i < identifiers.length; i += IMAGES_PER_GOOGLE_DRIVE_BATCH_CALL) {
      const chunk = identifiers.slice(i, i + IMAGES_PER_GOOGLE_DRIVE_BATCH_CALL);
      const times = await this.getModifiedTimes(chunk);
      for (const [id, time] of times) result.set(id, time);
    }
    return result;
  }
}
