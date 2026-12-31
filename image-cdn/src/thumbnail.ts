import { getImageURL } from "./url";

const heights = { small: 400, large: 800 };
export const thumbnailSizes = ["small", "large"] as const;
export type Thumbnail = { id: string; size: (typeof thumbnailSizes)[number] };

export const getThumbnailKey = ({ id, size }: Thumbnail) => `${id}-${size}-google_drive`;

const thumbnailKey = new RegExp(`^(.*)-(?:${thumbnailSizes.join("|")})-google_drive$`);
export const getThumbnailId = (key: string) => thumbnailKey.exec(key)?.[1];

export const getThumbnailURL = ({ id, size }: Thumbnail, jpgQuality: number) => getImageURL(id, heights[size], jpgQuality);
