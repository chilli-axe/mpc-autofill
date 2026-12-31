import { Hono } from "hono";

import { publicFile } from "../../middleware/publicFile";
import { GoogleDriveService } from "../../service/GoogleDriveService";

export const metadata = new Hono<{ Bindings: Env }>().get("/:id", publicFile, async (c) => {
  const drive = new GoogleDriveService(c.env);
  return Response.json(await drive.getPublicImageMetadata(c.var.id));
});
