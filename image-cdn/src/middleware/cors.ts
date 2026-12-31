import type { MiddlewareHandler } from "hono";

const advertisedMethods = ["GET", "HEAD", "POST", "OPTIONS"];

export const imageCors: MiddlewareHandler = async (c, next) => {
  if (c.req.method === "GET") {
    await next();
    c.header("Access-Control-Allow-Origin", "*");
    return;
  }

  const headers = c.req.raw.headers;
  const requestedHeaders = headers.get("Access-Control-Request-Headers");
  if (!headers.has("Origin") || !headers.has("Access-Control-Request-Method") || requestedHeaders === null) {
    return c.body(null, 200, { Allow: advertisedMethods.join(", ") });
  }

  return c.body(null, 200, {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": advertisedMethods.join(","),
    "Access-Control-Allow-Headers": requestedHeaders,
    "Access-Control-Max-Age": "86400",
  });
};
