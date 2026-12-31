import { Hono } from "hono";

import { parseImageOptions } from "./http/validation";
import { imageCors } from "./middleware/cors";
import { imageMethod } from "./middleware/imageMethod";
import { full } from "./routes/google_drive/full";
import { large } from "./routes/google_drive/large";
import { metadata } from "./routes/google_drive/metadata";
import { original } from "./routes/google_drive/original";
import { small } from "./routes/google_drive/small";
import { DriveResponseError } from "./service/GoogleDriveService";

const app = new Hono<{ Bindings: Env }>({ getPath: (request) => new URL(request.url).pathname });

app.use("/images/*", imageMethod, imageCors);

app.route("/images/google_drive/metadata", metadata);
app.route("/images/google_drive/original", original);
app.route("/images/google_drive/small", small);
app.route("/images/google_drive/large", large);
app.route("/images/google_drive/full", full);

app.notFound((c) => {
  if (!c.req.path.startsWith("/images/")) return new Response("Unknown endpoint.", { status: 404 });
  // Legacy clients see invalid query errors even when the image path is malformed.
  parseImageOptions(c.req.url);
  return new Response("Malformed URL.", { status: 400 });
});

app.onError((error) => {
  if (error instanceof DriveResponseError) return new Response(null, { status: error.status });
  throw error;
});

export { ThumbnailRefreshWorkflow } from "./workflow/ThumbnailRefreshWorkflow";
export default app;
