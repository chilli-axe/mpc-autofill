import { z } from "zod";

import { GoogleDriveClient } from "./GoogleDriveClient";

const imageType = z.enum(["image/png", "image/jpeg"]);

export class DriveResponseError extends Error {
  constructor(readonly status: number) {
    super(`Google Drive request failed with status ${status}`);
  }
}

export class GoogleDriveService {
  private readonly client: GoogleDriveClient;

  constructor(env: Env) {
    this.client = new GoogleDriveClient(env);
  }

  private async download(id: string, init: RequestInit) {
    const image = await this.client.fetchPublicFile(id, init);
    if (!image) throw new DriveResponseError(429);
    if (!image.ok) throw new DriveResponseError(image.status);
    const type = imageType.safeParse(image.headers.get("Content-Type")?.split(";")[0]);
    if (!type.success) throw new DriveResponseError(415);
    return { body: image.body, type: type.data };
  }

  getOriginalImage(id: string) {
    return this.download(id, {});
  }

  async getPublicImageMetadata(id: string) {
    // Prove anonymous download access before consulting the workflow account for metadata.
    const image = await this.download(id, { headers: { Range: "bytes=0-7" } });
    await image.body?.cancel();

    const response = await this.client.fetchMetadata(id);
    if (!response) throw new DriveResponseError(502);
    if (!response.ok) throw new DriveResponseError(response.status);
    const { name, sha256Checksum } = await response.json<{ name: string; sha256Checksum?: string }>();
    return { name, sha256Checksum };
  }
}
