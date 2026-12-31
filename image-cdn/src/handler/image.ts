import { GoogleDriveService } from "../service/GoogleDriveService";
import { R2Service } from "../service/R2Service";
import { ImageSize, ImageType } from "../types";
import { getImageURL } from "../url";

export const handleImageRequest = async (url: URL, request: Request, env: Env, ctx: ExecutionContext): Promise<Response> => {
  const driveFile = /^\/images\/google_drive\/(metadata|original)\/([a-zA-Z0-9_-]+)$/.exec(url.pathname);
  if (driveFile) {
    const drive = new GoogleDriveService(env);
    return drive.getPublicImage(driveFile[2], driveFile[1] === "metadata");
  }
  const pathRegex = new RegExp(/^\/images\/(google_drive)\/(small|large|full)\/(.+)\.jpg$/);
  const unpackedPath = pathRegex.exec(url.pathname);
  const rawDpi = url.searchParams.get("dpi");
  const rawJPGQuality = url.searchParams.get("jpgQuality");
  const dpi: number | undefined = rawDpi ? parseInt(rawDpi) : undefined;
  if (dpi !== undefined && !(dpi > 0 && dpi <= 1500)) {
    throw new Error(`invalid DPI ${rawDpi}`);
  }
  const jpgQuality: number | undefined = rawJPGQuality ? parseInt(rawJPGQuality) : 100;
  if (jpgQuality !== undefined && !(jpgQuality > 0 && jpgQuality <= 100)) {
    throw new Error(`invalid JPG quality ${rawJPGQuality}`);
  }
  if (unpackedPath === null) {
    return new Response(`Malformed URL.`, { status: 400 });
  }
  const imageType: ImageType = unpackedPath[1] as ImageType;
  const imageSize: ImageSize = unpackedPath[2] as ImageSize;
  const imageIdentifier = unpackedPath[3];

  const imageKey = R2Service.getImageKey(imageType, imageSize, imageIdentifier);

  switch (request.method) {
    case "GET":
      switch (imageSize) {
        case "small":
        case "large":
          return R2Service.getThumbnail(env, ctx, getImageURL(imageType, imageSize, undefined, jpgQuality, imageIdentifier), imageKey);
        case "full":
          return fetch(getImageURL(imageType, imageSize, dpi, jpgQuality, imageIdentifier));
        default:
          throw new Error(`Invalid image size ${imageSize}`);
      }
    default:
      return new Response(`Invalid method ${request.method}. GET or PUT expected.`, { status: 400 });
  }
};
