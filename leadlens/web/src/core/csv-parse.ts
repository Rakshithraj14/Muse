export const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_IMPORT_ROWS = 5_000;

export interface CsvParseResult {
  rows: string[][];
  delimiter: "," | ";" | "\t";
  encoding: "utf-8" | "utf-8-bom" | "utf-16le" | "utf-16be" | "windows-1252";
  /** Shown to the user when non-UTF-8 fallback was used or malformed quoting was detected. */
  warnings: string[];
}

export class ImportFileError extends Error {
  constructor(
    readonly code:
      | "empty_file"
      | "file_too_large"
      | "too_many_rows"
      | "unsupported_format"
      | "legacy_xls"
      | "bad_encoding"
      | "corrupt_file"
      | "encrypted_file"
      | "zip_bomb"
      | "empty_sheet",
    message: string,
  ) {
    super(message);
    this.name = "ImportFileError";
  }
}

/**
 * Decodes CSV bytes safely: handles UTF-8 (strict), UTF-8/UTF-16 BOMs, and falls back to
 * Windows-1252 with a warning. Rejects binary files disguised as CSV.
 */
export function decodeCsvBytes(bytes: Uint8Array): {
  text: string;
  encoding: CsvParseResult["encoding"];
  warnings: string[];
} {
  if (bytes.byteLength === 0) {
    throw new ImportFileError("empty_file", "This file is empty. Choose a CSV or Excel (.xlsx) file with leads.");
  }
  if (bytes.byteLength > MAX_IMPORT_FILE_BYTES) {
    const mb = (bytes.byteLength / (1024 * 1024)).toFixed(1);
    throw new ImportFileError(
      "file_too_large",
      `This file is ${mb} MB. The limit is ${MAX_IMPORT_FILE_BYTES / (1024 * 1024)} MB. Split it into smaller files and try again.`,
    );
  }

  // Reject well-known binary formats renamed to .csv
  if (isPdfMagic(bytes) || isImageMagic(bytes)) {
    throw new ImportFileError("unsupported_format", "This looks like a binary document or image, not a CSV file.");
  }

  const warnings: string[] = [];

  // UTF-8 BOM
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(3));
      assertTextNotBinary(text);
      return { text, encoding: "utf-8-bom", warnings };
    } catch (error) {
      if (error instanceof ImportFileError) throw error;
      // Fall through to windows-1252 fallback below
      const text = new TextDecoder("windows-1252").decode(bytes.subarray(3));
      assertTextNotBinary(text);
      warnings.push("This file had invalid UTF-8 characters. Opened as Western (Windows-1252). Check accented names in the preview.");
      return { text, encoding: "windows-1252", warnings };
    }
  }

  // UTF-16LE BOM
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    const text = decodeUtf16(bytes.subarray(2), "utf-16le");
    assertTextNotBinary(text);
    return { text, encoding: "utf-16le", warnings };
  }

  // UTF-16BE BOM
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    const text = decodeUtf16(bytes.subarray(2), "utf-16be");
    assertTextNotBinary(text);
    return { text, encoding: "utf-16be", warnings };
  }

  // Reject files containing raw null bytes (binary disguised as text without UTF-16 BOM)
  const sampleLen = Math.min(bytes.length, 8192);
  let nullCount = 0;
  for (let i = 0; i < sampleLen; i++) {
    if (bytes[i] === 0) nullCount++;
  }
  if (nullCount > 0) {
    throw new ImportFileError(
      "bad_encoding",
      "This file contains unreadable binary bytes. Save it as UTF-8 CSV or .xlsx and try again.",
    );
  }

  // Strict UTF-8 first
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    assertTextNotBinary(text);
    return { text, encoding: "utf-8", warnings };
  } catch (error) {
    if (error instanceof ImportFileError) throw error;
  }

  // Fallback to Windows-1252 (very common from Excel on Windows)
  const text = new TextDecoder("windows-1252").decode(bytes);
  assertTextNotBinary(text);
  warnings.push(
    "This file is not valid UTF-8. It was opened using Windows-1252 encoding. Check special or accented characters in the preview.",
  );
  return { text, encoding: "windows-1252", warnings };
}

function decodeUtf16(bytes: Uint8Array, encoding: "utf-16le" | "utf-16be"): string {
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    throw new ImportFileError("bad_encoding", "This UTF-16 file is damaged or truncated. Re-export it as UTF-8 CSV.");
  }
}

function assertTextNotBinary(text: string): void {
  const sample = text.slice(0, 8192);
  if (!sample.length) return;
  let control = 0;
  for (let i = 0; i < sample.length; i++) {
    const code = sample.charCodeAt(i);
    // Allow tab (9), LF (10), CR (13). Flag C0 controls (0..8, 11..12, 14..31) and replacement char.
    if ((code < 9) || (code === 11) || (code === 12) || (code >= 14 && code <= 31)) {
      control++;
    }
  }
  if (control / sample.length > 0.05) {
    throw new ImportFileError(
      "bad_encoding",
      "This file could not be read as text. Save it as UTF-8 CSV or Excel (.xlsx) and try again.",
    );
  }
}

function isPdfMagic(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
}

function isImageMagic(bytes: Uint8Array): boolean {
  if (bytes.length < 4) return false;
  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const isPng = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  const isGif = bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46;
  return isJpeg || isPng || isGif;
}

/** Detects whether a CSV text uses commas, semicolons, or tabs based on the first non-empty lines. */
export function detectDelimiter(text: string): "," | ";" | "\t" {
  const candidates: ReadonlyArray<"," | ";" | "\t"> = [",", ";", "\t"];
  const lines: string[] = [];
  let inQuotes = false;
  let start = 0;
  for (let i = 0; i < text.length && lines.length < 10; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (inQuotes && text[i + 1] === '"') i++;
      else inQuotes = !inQuotes;
    } else if ((ch === "\n" || ch === "\r") && !inQuotes) {
      const line = text.slice(start, i).trim();
      if (line) lines.push(line);
      if (ch === "\r" && text[i + 1] === "\n") i++;
      start = i + 1;
    }
  }
  if (lines.length < 10 && start < text.length) {
    const last = text.slice(start).trim();
    if (last) lines.push(last);
  }
  if (lines.length === 0) return ",";

  let best: "," | ";" | "\t" = ",";
  let bestScore = -1;
  for (const delim of candidates) {
    const counts = lines.map((line) => countUnquoted(line, delim));
    const total = counts.reduce((a, b) => a + b, 0);
    if (total === 0) continue;
    const min = Math.min(...counts);
    const max = Math.max(...counts);
    // Prefer delimiters that appear consistently on every sampled line.
    const consistency = min === max ? 10 : min > 0 ? 3 : 0;
    const score = consistency * 100 + total;
    if (score > bestScore) {
      bestScore = score;
      best = delim;
    }
  }
  return best;
}

function countUnquoted(line: string, delim: string): number {
  let count = 0;
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') i++;
      else inQuotes = !inQuotes;
    } else if (ch === delim && !inQuotes) {
      count++;
    }
  }
  return count;
}

/** Parses RFC 4180 CSV bytes into rows of strings with encoding safety and row limits. */
export function parseCsvBytes(bytes: Uint8Array): CsvParseResult {
  const { text, encoding, warnings } = decodeCsvBytes(bytes);
  const delimiter = detectDelimiter(text);
  const { rows, hasUnclosedQuote } = parseCsvText(text, delimiter);
  if (hasUnclosedQuote) {
    warnings.push("A quoted field was not closed properly. Check the preview to make sure rows line up.");
  }
  const nonEmpty = trimEmptyRows(rows);
  if (nonEmpty.length === 0) {
    throw new ImportFileError("empty_sheet", "This file has no rows to import.");
  }
  if (nonEmpty.length - 1 > MAX_IMPORT_ROWS) {
    throw new ImportFileError(
      "too_many_rows",
      `This file has ${nonEmpty.length - 1} data rows. The limit is ${MAX_IMPORT_ROWS.toLocaleString()} rows per import. Split it into smaller files and try again.`,
    );
  }
  return { rows: nonEmpty, delimiter, encoding, warnings };
}

export function parseCsvText(
  text: string,
  delimiter: "," | ";" | "\t" = ",",
): { rows: string[][]; hasUnclosedQuote: boolean } {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let fieldStarted = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"' && !fieldStarted) {
      inQuotes = true;
      fieldStarted = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = "";
      fieldStarted = false;
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      if (rows.length > MAX_IMPORT_ROWS + 50) {
        throw new ImportFileError(
          "too_many_rows",
          `This file has more than ${MAX_IMPORT_ROWS.toLocaleString()} rows. Split it into smaller files and try again.`,
        );
      }
      row = [];
      field = "";
      fieldStarted = false;
    } else {
      field += ch;
      if (ch !== " " && ch !== "\t") fieldStarted = true;
    }
  }

  if (fieldStarted || field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return { rows, hasUnclosedQuote: inQuotes };
}

export function trimEmptyRows(rows: string[][]): string[][] {
  return rows.filter((row) => row.some((cell) => cell.trim() !== ""));
}
