import type { WorkflowEvent } from "cloudflare:workers";
import { WorkflowEntrypoint, WorkflowStep } from "cloudflare:workers";
import { NonRetryableError } from "cloudflare:workflows";

import { DriveBatchRateLimitError } from "../service/driveBatch";
import { DriveConfigurationError, GoogleDriveClient } from "../service/GoogleDriveClient";
import { ThumbnailService } from "../service/ThumbnailService";
import { getThumbnailId, getThumbnailKey, thumbnailSizes } from "../thumbnail";

const IMAGES_PER_R2_LIST_CALL = 1000;
const R2_LIST_CALLS_PER_WORKFLOW_STEP = 10;

export class ThumbnailRefreshWorkflow extends WorkflowEntrypoint<Env> {
  async run(event: WorkflowEvent<unknown>, step: WorkflowStep) {
    let cursor: string | undefined;
    let batchIndex = 0;

    while (true) {
      const { nextCursor, truncated } = await step.do(`process-batch-${batchIndex}`, async () => {
        try {
          return await this.processBatch(batchIndex, cursor);
        } catch (error) {
          if (error instanceof DriveConfigurationError) throw new NonRetryableError(error.message);
          if (error instanceof DriveBatchRateLimitError) throw new NonRetryableError(error.message, error.part);
          throw error;
        }
      });
      if (!truncated || nextCursor === undefined) {
        break;
      }
      cursor = nextCursor;
      batchIndex += 1;
    }
  }

  async processBatch(batchIndex: number, cursor: string | undefined): Promise<{ nextCursor: string | undefined; truncated: boolean }> {
    const drive = new GoogleDriveClient(this.env);
    await drive.refreshAccessToken();
    if (!drive.accessToken) {
      throw new Error("Couldn't get access token");
    }

    let nextCursor = cursor;
    let truncated = false;

    for (let pageIndex = 0; pageIndex < R2_LIST_CALLS_PER_WORKFLOW_STEP; pageIndex++) {
      const listed = await this.env.thumbnails.list({ limit: IMAGES_PER_R2_LIST_CALL, cursor: nextCursor });
      if (listed.objects.length === 0) {
        console.log("No objects to process - exiting");
        return { nextCursor: undefined, truncated: false };
      }

      console.log(
        `Processing batch ${batchIndex}, R2 page ${pageIndex + 1}/${R2_LIST_CALLS_PER_WORKFLOW_STEP} (cursor: ${nextCursor ?? "start"}), ${
          listed.objects.length
        } objects`
      );

      const identifiers = [...new Set(listed.objects.map((object) => getThumbnailId(object.key)).filter((id) => id !== undefined))];
      const modifiedTimes = await drive.getBatchModifiedTimes(identifiers);

      await Promise.all(listed.objects.map((obj) => this.refreshIfStale(modifiedTimes, obj)));

      truncated = listed.truncated;
      nextCursor = listed.truncated ? listed.cursor : undefined;
      if (!listed.truncated || nextCursor === undefined) {
        return { nextCursor, truncated };
      }
    }

    return { nextCursor, truncated };
  }

  async refreshIfStale(modifiedTimes: Map<string, Date | null>, object: R2Object): Promise<boolean> {
    const identifier = getThumbnailId(object.key);
    if (identifier === undefined) return false;
    const googleDriveTime = modifiedTimes.get(identifier);

    if (googleDriveTime === null) {
      console.log(`Removing ${identifier} from system following 404...`);
      await Promise.all(thumbnailSizes.map((size) => this.env.thumbnails.delete(getThumbnailKey({ id: identifier, size }))));
      return false;
    }

    if (googleDriveTime === undefined) {
      console.log(`Could not fetch modifiedTime for image ${identifier}`);
      return false;
    }

    if (googleDriveTime > object.uploaded) {
      console.log(`${identifier} is stale - refreshing thumbnails`);
      const thumbnails = new ThumbnailService(this.env.thumbnails);
      await Promise.all(thumbnailSizes.map((size) => thumbnails.putImage({ id: identifier, size }, 100, true)));
      return true;
    }

    return false;
  }
}
