import { Hono } from "hono";

import { transformedImage } from "../../middleware/transformedImage";
import { getFullImageURL } from "../../url";

export const full = new Hono().get("/*", transformedImage, (c) => {
  const { dpi, jpgQuality } = c.var.options;
  return fetch(getFullImageURL(c.var.id, dpi, jpgQuality));
});
