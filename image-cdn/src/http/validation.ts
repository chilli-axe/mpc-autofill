import type { Context } from "hono";
import { basePath } from "hono/route";
import { z } from "zod";

// Hono decodes route parameters, but image identifiers must retain their original encoding.
export const rawImagePath = (c: Context) => c.req.path.slice(basePath(c).length + 1);

export const driveId = z.string().regex(/^[a-zA-Z0-9_-]+$/);
export const imageFile = z
  .string()
  .min(5)
  .endsWith(".jpg")
  .transform((file) => file.slice(0, -4));

const imageOption = (maximum: number) =>
  z
    .string()
    .transform((value) => parseInt(value))
    .pipe(z.number().positive().max(maximum))
    .optional();

const imageOptions = z.object({
  dpi: imageOption(1500),
  jpgQuality: imageOption(100).default(100),
});

export const parseImageOptions = (url: string) => {
  const params = new URL(url).searchParams;
  const result = imageOptions.safeParse({
    dpi: params.get("dpi") || undefined,
    jpgQuality: params.get("jpgQuality") || undefined,
  });
  if (result.success) return result.data;
  if (result.error.issues[0].path[0] === "dpi") throw new Error(`invalid DPI ${params.get("dpi")}`);
  throw new Error(`invalid JPG quality ${params.get("jpgQuality")}`);
};
