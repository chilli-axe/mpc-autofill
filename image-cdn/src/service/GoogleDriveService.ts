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

  async getPublicImageMetadata(id: string) {
    // Prove anonymous download access before consulting the workflow account for metadata.
    const image = await this.client.fetchPublicFile(id, { headers: { Range: "bytes=0-7" } });
    if (!image) throw new DriveResponseError(429);
    await image.body?.cancel();
    if (!image.ok) throw new DriveResponseError(image.status);
    const type = imageType.safeParse(image.headers.get("Content-Type")?.split(";")[0]);
    if (!type.success) throw new DriveResponseError(415);

    const response = await this.client.fetchMetadata(id);
    if (!response) throw new DriveResponseError(502);
    if (!response.ok) throw new DriveResponseError(response.status);
    const { name, sha256Checksum } = await response.json<{ name: string; sha256Checksum?: string }>();
    return { name, sha256Checksum };
  }
}
