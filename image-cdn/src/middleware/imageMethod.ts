import type { MiddlewareHandler } from "hono";

export const imageMethod: MiddlewareHandler = async (c, next) => {
  if (c.req.path === "/images") return c.notFound();

  // Hono also dispatches HEAD requests to GET handlers.
  if (c.req.method !== "GET" && c.req.method !== "OPTIONS") {
    return new Response("Unsupported HTTP method.", { status: 400 });
  }
  await next();
};
