/** Helpers for uploading locally captured JPEG thumbnails/photos to R2 via the API. */

const DATA_URL = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/;

export function dataUrlToBytes(dataUrl: string): { bytes: Uint8Array; mimeType: string } | null {
  const match = DATA_URL.exec(dataUrl);
  if (!match) return null;
  const [, mimeType, base64] = match;
  if (!mimeType || !base64) return null;
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return { bytes, mimeType };
  } catch {
    return null;
  }
}

export function dataUrlToBase64(dataUrl: string): { data: string; mimeType: "image/jpeg" | "image/png" | "image/webp" } | null {
  const match = DATA_URL.exec(dataUrl);
  if (!match) return null;
  const [, mimeType, data] = match;
  if (!mimeType || !data) return null;
  return { mimeType: mimeType as "image/jpeg" | "image/png" | "image/webp", data };
}
