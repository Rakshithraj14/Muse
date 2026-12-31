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
  const tooLarge = () => new HttpError(413, "too_large", "The request is too large.");
  if (Number(request.headers.get("Content-Length")) > maxBytes) throw tooLarge();
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > maxBytes) throw tooLarge();
  return new TextDecoder().decode(bytes);
}

export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, "invalid_json", "The request body is not valid JSON.");
  }
}
