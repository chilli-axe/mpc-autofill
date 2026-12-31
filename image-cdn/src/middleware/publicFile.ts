import type { MiddlewareHandler } from "hono";

import { driveId, rawImagePath } from "../http/validation";

export const publicFile: MiddlewareHandler<{ Variables: { id: string } }> = async (c, next) => {
  const id = driveId.safeParse(rawImagePath(c));
  if (!id.success) return c.notFound();
  c.set("id", id.data);
  await next();
};
