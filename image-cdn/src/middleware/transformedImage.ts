import type { MiddlewareHandler } from "hono";

import { imageFile, parseImageOptions, rawImagePath } from "../http/validation";

type Variables = { id: string; options: ReturnType<typeof parseImageOptions> };

export const transformedImage: MiddlewareHandler<{ Variables: Variables }> = async (c, next) => {
  const id = imageFile.safeParse(rawImagePath(c));
  if (!id.success) return c.notFound();
  c.set("id", id.data);
  c.set("options", parseImageOptions(c.req.url));
  await next();
};
