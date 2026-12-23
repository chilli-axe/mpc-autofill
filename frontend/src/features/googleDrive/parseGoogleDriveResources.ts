import { GoogleDriveResource } from "@/common/types";

const driveId = /^[a-zA-Z0-9_-]+$/;

function parseResource(input: string): GoogleDriveResource | undefined {
  if (driveId.test(input)) return { id: input };
  if (!URL.canParse(input)) return;

  const url = new URL(input);
  if (url.protocol !== "https:" || url.hostname !== "drive.google.com") return;

  const id = /^\/(?:open|uc)\/?$/.test(url.pathname)
    ? url.searchParams.get("id")
    : url.pathname.match(
        /^\/(?:drive\/(?:u\/\d+\/)?folders|file\/d)\/([^/]+)(?:\/|$)/
      )?.[1];
  const resourceKey = url.searchParams.get("resourcekey");
  if (
    !id ||
    !driveId.test(id) ||
    (resourceKey !== null && !driveId.test(resourceKey))
  )
    return;
  return resourceKey ? { id, resourceKey } : { id };
}

export function parseGoogleDriveResources(
  input: string
): GoogleDriveResource[] {
  const resources = new Map<string, GoogleDriveResource>();
  input.split("\n").forEach((line, index) => {
    const value = line.trim();
    if (!value) return;
    const resource = parseResource(value);
    if (!resource)
      throw new Error(`Invalid Google Drive link or ID on line ${index + 1}.`);
    if (resource.resourceKey || !resources.has(resource.id))
      resources.set(resource.id, resource);
  });
  return Array.from(resources.values());
}
