import { getWorkerImageURL } from "@/common/image";
import { CardDocument } from "@/common/types";

export const getFullImageURL = (
  cardDocument: CardDocument
): string | undefined => getWorkerImageURL(cardDocument, "full", 1500);

export const getImageFileName = (cardDocument: CardDocument): string =>
  `${cardDocument.name} (${cardDocument.identifier}).${cardDocument.extension}`;

export async function fetchImage(
  url: string | undefined,
  signal?: AbortSignal
) {
  if (!url) throw new Error("Missing image URL");
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(response.statusText);
  return response;
}
