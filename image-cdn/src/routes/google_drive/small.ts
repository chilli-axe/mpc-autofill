import { Hono } from "hono";

import { transformedImage } from "../../middleware/transformedImage";
import { ThumbnailService } from "../../service/ThumbnailService";

export const small = new Hono<{ Bindings: Env }>().get("/*", transformedImage, (c) => {
  const thumbnails = new ThumbnailService(c.env.thumbnails);
  return thumbnails.getThumbnail(c.executionCtx, { id: c.var.id, size: "small" }, c.var.options.jpgQuality);
});
