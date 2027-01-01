import type { z } from "@leadlens/shared/schemas";

/** Well above the largest valid lead, whose notes may hold 10,000 characters. */
const MAX_BODY_BYTES = 100_000;

/** Thrown anywhere in a handler to answer with an error. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** Added to the body next to `error`. */
    readonly details: Record<string, unknown> = {},
    readonly headers: Record<string, string> = {},
  ) {
    super(message);
  }

  toResponse(): Response {
    const { status, code, message, details, headers } = this;
    return json({ error: { code, message }, ...details }, { status, headers });
  }
}

export function json(body: unknown, init?: ResponseInit): Response {
  return Response.json(body, init);
}

export function errorResponse(
  status: number,
  code: string,
  message: string,
  headers?: Record<string, string>,
): Response {
  return new HttpError(status, code, message, {}, headers).toResponse();
}

export function parse<Schema extends z.ZodType>(schema: Schema, value: unknown): z.output<Schema> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const issues = result.error.issues.map(({ path, message }) => ({ path: path.join("."), message }));
  throw new HttpError(400, "invalid_request", "Some fields are missing or invalid.", { issues });
}

export async function readBody<Schema extends z.ZodType>(
  request: Request,
  schema: Schema,
  maxBytes?: number,
): Promise<z.output<Schema>> {
  return parse(schema, parseJson(await readText(request, maxBytes)));
}

/** The body exactly as it was sent, as signatures need it. */
export async function readText(request: Request, maxBytes = MAX_BODY_BYTES): Promise<string> {
  return new TextDecoder().decode(await readBytes(request, maxBytes, "The request is too large."));
}

/**
 * Stops reading at the limit. A request does not have to state its length, and holding all of a
 * huge one would take the memory of every other request in this Worker.
 */
export async function readBytes(request: Request, maxBytes: number, message: string): Promise<Uint8Array> {
  const tooLarge = () => new HttpError(413, "too_large", message);
  if (Number(request.headers.get("Content-Length")) > maxBytes) throw tooLarge();
  const reader = (request.body as ReadableStream<Uint8Array> | null)?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => {});
      throw tooLarge();
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, "invalid_json", "The request body is not valid JSON.");
  }
}
