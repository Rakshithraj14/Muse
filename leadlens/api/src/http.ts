export function json(body: unknown, init?: ResponseInit): Response {
  return Response.json(body, init);
}

export function errorResponse(
  status: number,
  code: string,
  message: string,
  headers?: Record<string, string>,
): Response {
  return json({ error: { code, message } }, { status, headers });
}

export function notImplemented(): Response {
  return errorResponse(501, "not_implemented", "This endpoint is not implemented yet.");
}
