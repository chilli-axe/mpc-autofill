import { Hono } from "hono";

import { publicFile } from "../../middleware/publicFile";
import { GoogleDriveService } from "../../service/GoogleDriveService";

export const original = new Hono<{ Bindings: Env }>().get("/:id", publicFile, async (c) => {
  const drive = new GoogleDriveService(c.env);
  const { body, type } = await drive.getOriginalImage(c.var.id);
  return new Response(body, {
    headers: { "Content-Type": type, "Cache-Control": "no-transform", "X-Content-Type-Options": "nosniff" },
  });
});
