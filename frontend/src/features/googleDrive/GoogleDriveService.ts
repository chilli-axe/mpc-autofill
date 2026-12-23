import {
  GoogleDriveFile,
  GoogleDriveImageMimeTypes,
  GoogleDriveResource,
} from "@/common/types";

export const folderMimeType = "application/vnd.google-apps.folder";
const fields =
  "id,name,mimeType,resourceKey,trashed,size,modifiedTime,imageMediaMetadata,parents";

export type DriveMetadata = GoogleDriveResource &
  Pick<
    GoogleDriveFile,
    | "name"
    | "mimeType"
    | "trashed"
    | "size"
    | "modifiedTime"
    | "imageMediaMetadata"
  > & { parents?: string[] };

interface DrivePage {
  files: DriveMetadata[];
  nextPageToken?: string;
}

type DelayFn = (ms: number) => Promise<void>;
const defaultDelay: DelayFn = (ms) =>
  new Promise((resolve) => setTimeout(resolve, ms));

class Semaphore {
  private active = 0;
  private readonly queue: Array<() => void> = [];

  constructor(private readonly concurrency: number) {}

  async acquire(): Promise<void> {
    if (this.active < this.concurrency) {
      this.active++;
      return;
    }
    await new Promise<void>((resolve) => this.queue.push(resolve));
    this.active++;
  }

  release(): void {
    this.active--;
    this.queue.shift()?.();
  }
}

export class GoogleDriveService {
  private readonly delayFn: DelayFn;
  private readonly semaphore: Semaphore;

  constructor(
    private readonly apiKey: string,
    delayFn: DelayFn = defaultDelay,
    concurrency = 6
  ) {
    this.delayFn = delayFn;
    this.semaphore = new Semaphore(concurrency);
  }

  async executeCall(
    resource: string,
    params: URLSearchParams,
    target?: GoogleDriveResource
  ) {
    const url = `https://www.googleapis.com/drive/v3/${resource}?${params}`;
    const headers: Record<string, string> = { "X-Goog-Api-Key": this.apiKey };
    if (target?.resourceKey)
      headers[
        "X-Goog-Drive-Resource-Keys"
      ] = `${target.id}/${target.resourceKey}`;
    const MAX_RETRIES = 4;
    let delay = 1000;

    await this.semaphore.acquire();
    try {
      for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
        const response = await fetch(url, { headers, method: "GET" });

        if (response.ok) return response.json();
        const reason =
          response.status === 403
            ? (await response.json()).error?.errors?.[0]?.reason
            : undefined;
        const rateLimited =
          response.status === 429 ||
          reason === "rateLimitExceeded" ||
          reason === "userRateLimitExceeded";
        if (rateLimited && attempt < MAX_RETRIES) {
          const retryAfter = response.headers.get("Retry-After");
          await this.delayFn(
            retryAfter != null ? parseInt(retryAfter) * 1000 : delay
          );
          delay *= 2;
          continue;
        }

        if (
          target &&
          (response.status === 404 ||
            (response.status === 403 &&
              reason === "insufficientFilePermissions"))
        ) {
          throw new Error(
            `Cannot access Google Drive resource ${target.id} (${response.status}). Check the ID and share it with “Anyone with the link”.`
          );
        }
        throw new Error(
          `Google Drive API error: ${response.status} ${response.statusText}`
        );
      }
    } finally {
      this.semaphore.release();
    }
  }

  async resolveResources(
    resources: GoogleDriveResource[]
  ): Promise<DriveMetadata[]> {
    return Promise.all(
      resources.map(async (resource) => {
        const file = await this.getFileById(resource);
        if (
          file.trashed ||
          (file.mimeType !== folderMimeType &&
            !GoogleDriveImageMimeTypes.includes(file.mimeType))
        ) {
          throw new Error(
            `Choose a Google Drive folder, PNG or JPEG image instead of “${file.name}”.`
          );
        }
        return {
          ...file,
          resourceKey: file.resourceKey ?? resource.resourceKey,
        };
      })
    );
  }

  async getFolderContents(
    folder: GoogleDriveResource
  ): Promise<DriveMetadata[]> {
    const types = [folderMimeType, ...GoogleDriveImageMimeTypes]
      .map((type) => `mimeType='${type}'`)
      .join(" or ");
    const params = new URLSearchParams({
      q: `'${folder.id}' in parents and trashed=false and (${types})`,
      fields: `nextPageToken,files(${fields})`,
      pageSize: "500",
      supportsAllDrives: "true",
      includeItemsFromAllDrives: "true",
    });
    const files: DriveMetadata[] = [];
    while (true) {
      const page: DrivePage = await this.executeCall("files", params, folder);
      files.push(...page.files);
      if (!page.nextPageToken) return files;
      params.set("pageToken", page.nextPageToken);
    }
  }

  async getFileById(resource: GoogleDriveResource): Promise<DriveMetadata> {
    return this.executeCall(
      `files/${resource.id}`,
      new URLSearchParams({ fields, supportsAllDrives: "true" }),
      resource
    );
  }
}
