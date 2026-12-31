export class DriveBatchRateLimitError extends Error {
  constructor(readonly part: string) {
    super("Exceeded Google Drive rate limit");
  }
}

export function buildModifiedTimesRequest(identifiers: string[]) {
  const boundary = `batch_${crypto.randomUUID().replace(/-/g, "")}`;
  const bodyParts = identifiers.map((id) =>
    [
      `--${boundary}`,
      "Content-Type: application/http",
      `Content-ID: <${id}>`,
      "",
      `GET /drive/v3/files/${encodeURIComponent(id)}?fields=modifiedTime`,
      "",
    ].join("\r\n")
  );
  const body = bodyParts.join("\r\n") + `\r\n--${boundary}--`;

  return { body, boundary };
}

export async function readModifiedTimesResponse(response: Response) {
  const responseText = await response.text();
  const contentType = response.headers.get("Content-Type") ?? "";
  const boundaryMatch = contentType.match(/boundary=["']?([^"';,\s]+)["']?/);
  if (!boundaryMatch) {
    throw new Error(`Could not parse batch response boundary from: ${contentType}`);
  }
  const responseBoundary = boundaryMatch[1];

  return parseBatchModifiedTimesResponse(responseText, responseBoundary);
}

export function parseBatchModifiedTimesResponse(responseText: string, boundary: string): Map<string, Date | null> {
  const result = new Map<string, Date | null>();
  for (const part of responseText.split(`--${boundary}`)) {
    const contentIdMatch = part.match(/Content-ID:\s*<response-([^>]+)>/i);
    if (!contentIdMatch) continue;
    const id = contentIdMatch[1];

    const statusMatch = part.match(/HTTP\/[\d.]+ (\d+)/);
    if (!statusMatch) continue;
    const status = parseInt(statusMatch[1], 10);

    if (status === 404) {
      result.set(id, null);
    } else if (status === 200) {
      const jsonStart = part.indexOf("{");
      const jsonEnd = part.lastIndexOf("}");
      if (jsonStart !== -1 && jsonEnd !== -1) {
        try {
          const data = JSON.parse(part.slice(jsonStart, jsonEnd + 1)) as { modifiedTime?: string };
          if (data.modifiedTime) {
            result.set(id, new Date(data.modifiedTime));
          }
        } catch (err) {
          console.warn(`Failed to parse modifiedTime JSON for ${id}`, err);
        }
      }
    } else if (status === 403) {
      console.warn(`Request for modifiedTime resulted in response status ${status}, likely exceeded rate limit`, part);
      throw new DriveBatchRateLimitError(part);
    } else {
      console.warn(`Request for modifiedTime resulted in unknown response status ${status}`, part);
    }
  }
  return result;
}
