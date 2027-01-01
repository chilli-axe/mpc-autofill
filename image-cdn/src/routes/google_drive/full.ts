import { Hono } from "hono";

import { driveId } from "../../http/validation";
import { imageRequest } from "../../middleware/imageRequest";
import { getFullImageURL } from "../../url";

export const full = new Hono().get("/*", imageRequest, (c) => {
  const { dpi, jpgQuality } = c.var.options;
  const id = driveId.safeParse(c.var.id);
  if (!id.success) {
    return c.notFound();
  }

  return fetch(getFullImageURL(id.data, dpi, jpgQuality));
});
