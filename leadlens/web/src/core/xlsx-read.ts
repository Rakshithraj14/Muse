import { ImportFileError, MAX_IMPORT_FILE_BYTES, MAX_IMPORT_ROWS, trimEmptyRows } from "./csv-parse";

const MAX_ENTRY_UNCOMPRESSED_BYTES = 20 * 1024 * 1024; // 20 MB per XML entry
const MAX_TOTAL_UNCOMPRESSED_BYTES = 30 * 1024 * 1024; // 30 MB total across entries read
const MAX_COMPRESSION_RATIO = 100;

export interface XlsxWorkbook {
  sheetNames: string[];
  sheetIndex: number;
  rows: string[][];
}

interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

/**
 * Reads an Excel `.xlsx` file without third-party dependencies, using native
 * `DecompressionStream("deflate-raw")` with strict streaming size/ratio guards.
 */
export async function parseXlsxBytes(bytes: Uint8Array, requestedSheetIndex = 0): Promise<XlsxWorkbook> {
  if (bytes.byteLength === 0) {
    throw new ImportFileError("empty_file", "This file is empty. Choose a valid .xlsx file.");
  }
  if (bytes.byteLength > MAX_IMPORT_FILE_BYTES) {
    const mb = (bytes.byteLength / (1024 * 1024)).toFixed(1);
    throw new ImportFileError(
      "file_too_large",
      `This file is ${mb} MB. The limit is ${MAX_IMPORT_FILE_BYTES / (1024 * 1024)} MB. Split it into smaller files or export as CSV.`,
    );
  }
  if (isLegacyOle(bytes)) {
    throw new ImportFileError(
      "legacy_xls",
      "Older .xls files and password-protected Excel files are not supported. Save the sheet as .xlsx or UTF-8 CSV and try again.",
    );
  }
  if (!isZipMagic(bytes)) {
    throw new ImportFileError(
      "corrupt_file",
      "This file is not a valid Excel (.xlsx) workbook. Try exporting it again as .xlsx or CSV.",
    );
  }

  const entries = readZipDirectory(bytes);
  const byName = new Map(entries.map((e) => [normalizeZipPath(e.name), e]));
  let totalRead = 0;

  async function readText(path: string): Promise<string | null> {
    const entry = byName.get(normalizeZipPath(path));
    if (!entry) return null;
    const data = await extractZipEntry(bytes, entry, MAX_TOTAL_UNCOMPRESSED_BYTES - totalRead);
    totalRead += data.byteLength;
    return new TextDecoder("utf-8", { fatal: false }).decode(data);
  }

  const workbookXml = await readText("xl/workbook.xml");
  if (!workbookXml) {
    if (byName.has("encryptedpackage") || byName.has("encryptioninfo")) {
      throw new ImportFileError("encrypted_file", "This workbook is password-protected. Remove the password or export as CSV.");
    }
    throw new ImportFileError("corrupt_file", "This .xlsx file is missing its workbook definition.");
  }

  const relsXml = await readText("xl/_rels/workbook.xml.rels");
  const relTargets = parseRelationships(relsXml ?? "");
  const sheets = parseWorkbookSheets(workbookXml, relTargets);
  if (sheets.length === 0) {
    throw new ImportFileError("empty_sheet", "This Excel workbook has no readable worksheets.");
  }

  const sheetIndex = Math.max(0, Math.min(requestedSheetIndex, sheets.length - 1));
  const target = sheets[sheetIndex]!;
  const sheetXml = await readText(target.path);
  if (!sheetXml) {
    throw new ImportFileError("corrupt_file", `Could not read worksheet "${target.name}".`);
  }

  const sharedStringsXml = await readText("xl/sharedStrings.xml");
  const sharedStrings = sharedStringsXml ? parseSharedStrings(sharedStringsXml) : [];
  const rawRows = parseWorksheetXml(sheetXml, sharedStrings);
  const rows = trimEmptyRows(rawRows);
  if (rows.length === 0) {
    throw new ImportFileError("empty_sheet", `Worksheet "${target.name}" is empty.`);
  }
  if (rows.length - 1 > MAX_IMPORT_ROWS) {
    throw new ImportFileError(
      "too_many_rows",
      `Worksheet "${target.name}" has ${rows.length - 1} data rows. The limit is ${MAX_IMPORT_ROWS.toLocaleString()} rows per import. Split it into smaller files and try again.`,
    );
  }

  return {
    sheetNames: sheets.map((s) => s.name),
    sheetIndex,
    rows,
  };
}

export function isZipMagic(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    (bytes[2] === 0x03 || bytes[2] === 0x05) &&
    (bytes[3] === 0x04 || bytes[3] === 0x06)
  );
}

export function isLegacyOle(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 8 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0 &&
    bytes[4] === 0xa1 &&
    bytes[5] === 0xb1 &&
    bytes[6] === 0x1a &&
    bytes[7] === 0xe1
  );
}

function readZipDirectory(bytes: Uint8Array): ZipEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // End of Central Directory signature 0x06054b50, within last 65557 bytes.
  const minOffset = Math.max(0, bytes.byteLength - 65_557);
  let eocdOffset = -1;
  for (let i = bytes.byteLength - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new ImportFileError("corrupt_file", "This .xlsx archive is incomplete or damaged.");
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  if (totalEntries > 2000 || cdOffset >= bytes.byteLength) {
    throw new ImportFileError("corrupt_file", "This .xlsx archive has an invalid directory.");
  }

  const decoder = new TextDecoder("utf-8");
  const entries: ZipEntry[] = [];
  let pos = cdOffset;
  for (let i = 0; i < totalEntries; i++) {
    if (pos + 46 > bytes.byteLength || view.getUint32(pos, true) !== 0x02014b50) {
      throw new ImportFileError("corrupt_file", "This .xlsx archive directory is corrupted.");
    }
    const method = view.getUint16(pos + 10, true);
    const compressedSize = view.getUint32(pos + 20, true);
    const uncompressedSize = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localHeaderOffset = view.getUint32(pos + 42, true);
    if (pos + 46 + nameLen > bytes.byteLength) {
      throw new ImportFileError("corrupt_file", "This .xlsx archive entry is truncated.");
    }
    const name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    entries.push({ name, method, compressedSize, uncompressedSize, localHeaderOffset });
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

async function extractZipEntry(
  bytes: Uint8Array,
  entry: ZipEntry,
  remainingBudget: number,
): Promise<Uint8Array> {
  const maxAllowed = Math.min(MAX_ENTRY_UNCOMPRESSED_BYTES, remainingBudget);
  if (maxAllowed <= 0) {
    throw new ImportFileError("zip_bomb", "This .xlsx file expands too large to import safely.");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const offset = entry.localHeaderOffset;
  if (offset + 30 > bytes.byteLength || view.getUint32(offset, true) !== 0x04034b50) {
    throw new ImportFileError("corrupt_file", `Entry "${entry.name}" in this .xlsx file is damaged.`);
  }
  const localFlags = view.getUint16(offset + 6, true);
  if (localFlags & 0x1) {
    throw new ImportFileError("encrypted_file", "This workbook is password-protected. Remove the password or export as CSV.");
  }
  const nameLen = view.getUint16(offset + 26, true);
  const extraLen = view.getUint16(offset + 28, true);
  const dataStart = offset + 30 + nameLen + extraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > bytes.byteLength) {
    throw new ImportFileError("corrupt_file", `Entry "${entry.name}" in this .xlsx file is truncated.`);
  }

  // Pre-check header-declared uncompressed size (still enforce streaming limit below).
  if (entry.uncompressedSize > maxAllowed) {
    throw new ImportFileError("zip_bomb", "This .xlsx file expands too large to import safely.");
  }

  const compressed = bytes.subarray(dataStart, dataEnd);
  if (entry.method === 0) {
    if (compressed.byteLength > maxAllowed) {
      throw new ImportFileError("zip_bomb", "This .xlsx file expands too large to import safely.");
    }
    return compressed;
  }
  if (entry.method !== 8) {
    throw new ImportFileError("corrupt_file", `Unsupported compression method (${entry.method}) in .xlsx file.`);
  }

  if (typeof DecompressionStream === "undefined") {
    throw new ImportFileError("unsupported_format", "This browser cannot open compressed .xlsx files. Export as CSV instead.");
  }

  // Stream-decompress with hard byte limit + compression ratio guard.
  const maxByRatio = Math.max(256 * 1024, entry.compressedSize * MAX_COMPRESSION_RATIO);
  const hardLimit = Math.min(maxAllowed, maxByRatio);

  const stream = new DecompressionStream("deflate-raw");
  const writer = stream.writable.getWriter();
  const writePromise = writer
    .write(new Uint8Array(compressed))
    .then(() => writer.close())
    .catch(() => {
      // Cancelled early when uncompressed limit is hit; reader handles error reporting.
    });
  const reader = stream.readable.getReader();

  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > hardLimit) {
        await reader.cancel("Exceeded uncompressed limit").catch(() => {});
        throw new ImportFileError("zip_bomb", "This .xlsx file expands too large to import safely.");
      }
      chunks.push(value);
    }
    await writePromise;
  } catch (error) {
    if (error instanceof ImportFileError) throw error;
    throw new ImportFileError("corrupt_file", `Could not decompress "${entry.name}" from this .xlsx file.`);
  }

  const output = new Uint8Array(total);
  let cursor = 0;
  for (const chunk of chunks) {
    output.set(chunk, cursor);
    cursor += chunk.byteLength;
  }
  return output;
}

function normalizeZipPath(path: string): string {
  return path.replace(/^\/+/, "").replaceAll("\\", "/").toLowerCase();
}

function parseAttributes(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match: RegExpExecArray | null;
  while ((match = attrRe.exec(tag)) !== null) {
    attrs[match[1]!] = decodeXmlEntities(match[2] ?? match[3] ?? "");
  }
  return attrs;
}

function decodeXmlEntities(value: string): string {
  return value.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g, (whole, entity: string) => {
    switch (entity) {
      case "amp":
        return "&";
      case "lt":
        return "<";
      case "gt":
        return ">";
      case "quot":
        return '"';
      case "apos":
        return "'";
      default: {
        if (entity.startsWith("#x")) {
          const code = Number.parseInt(entity.slice(2), 16);
          return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
        }
        if (entity.startsWith("#")) {
          const code = Number.parseInt(entity.slice(1), 10);
          return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
        }
        return whole;
      }
    }
  });
}

function parseRelationships(xml: string): Map<string, string> {
  const map = new Map<string, string>();
  const re = /<Relationship\b([^>]*?)\/?>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(xml)) !== null) {
    const attrs = parseAttributes(match[1]!);
    const id = attrs.Id;
    const target = attrs.Target;
    if (!id || !target) continue;
    const clean = target.replace(/^\/+/, "");
    map.set(id, clean.toLowerCase().startsWith("xl/") ? clean : `xl/${clean}`);
  }
  return map;
}

function parseWorkbookSheets(
  xml: string,
  rels: Map<string, string>,
): Array<{ name: string; path: string }> {
  const result: Array<{ name: string; path: string }> = [];
  const re = /<(?:\w+:)?sheet\b([^>]*?)\/?>/gi;
  let match: RegExpExecArray | null;
  let fallbackIndex = 1;
  while ((match = re.exec(xml)) !== null) {
    const attrs = parseAttributes(match[1]!);
    const name = attrs.name ?? `Sheet ${fallbackIndex}`;
    const rid = attrs["r:id"] ?? attrs.id;
    const path = (rid && rels.get(rid)) || `xl/worksheets/sheet${fallbackIndex}.xml`;
    result.push({ name, path });
    fallbackIndex++;
  }
  return result;
}

function parseSharedStrings(xml: string): string[] {
  const strings: string[] = [];
  const siRe = /<(?:\w+:)?si(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?si>|<(?:\w+:)?si(?:\s[^>]*)?\/>/gi;
  let match: RegExpExecArray | null;
  while ((match = siRe.exec(xml)) !== null) {
    const body = match[1] ?? "";
    strings.push(extractTextRuns(body));
  }
  return strings;
}

function extractTextRuns(xml: string): string {
  // Ignore phonetic guides (<rPh>...</rPh>) so Asian spreadsheets don't duplicate text.
  const withoutPhonetic = xml.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/gi, "");
  const tRe = /<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/gi;
  let out = "";
  let m: RegExpExecArray | null;
  while ((m = tRe.exec(withoutPhonetic)) !== null) {
    out += decodeXmlEntities(m[1]!);
  }
  return out;
}

function columnLettersToIndex(letters: string): number {
  let index = 0;
  for (let i = 0; i < letters.length; i++) {
    const code = letters.toUpperCase().charCodeAt(i);
    if (code < 65 || code > 90) break;
    index = index * 26 + (code - 64);
  }
  return index - 1;
}

function parseWorksheetXml(xml: string, sharedStrings: string[]): string[][] {
  const rows: string[][] = [];
  const rowRe = /<(?:\w+:)?row\b([^>]*?)>([\s\S]*?)<\/(?:\w+:)?row>/gi;
  const cellRe = /<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/gi;
  let maxCols = 0;
  let rowMatch: RegExpExecArray | null;

  while ((rowMatch = rowRe.exec(xml)) !== null) {
    const body = rowMatch[2]!;
    const row: string[] = [];
    let colCursor = 0;
    cellRe.lastIndex = 0;
    let cellMatch: RegExpExecArray | null;

    while ((cellMatch = cellRe.exec(body)) !== null) {
      const attrs = parseAttributes(cellMatch[1]!);
      const cellBody = cellMatch[2] ?? "";
      let colIndex = colCursor;
      if (attrs.r) {
        const refMatch = attrs.r.match(/^([A-Za-z]+)/);
        if (refMatch) colIndex = columnLettersToIndex(refMatch[1]!);
      }
      if (colIndex < 0 || colIndex > 500) continue; // Ignore absurd column refs
      while (row.length < colIndex) row.push("");

      const cellType = attrs.t ?? "";
      let value = "";
      if (cellType === "inlineStr") {
        value = extractTextRuns(cellBody);
      } else {
        const vMatch = cellBody.match(/<(?:\w+:)?v(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?v>/i);
        const raw = vMatch ? decodeXmlEntities(vMatch[1]!) : "";
        if (cellType === "s") {
          const idx = Number.parseInt(raw, 10);
          value = Number.isInteger(idx) && idx >= 0 && idx < sharedStrings.length ? sharedStrings[idx]! : "";
        } else if (cellType === "b") {
          value = raw === "1" ? "true" : "false";
        } else if (cellType === "e") {
          value = ""; // Formula errors like #N/A become empty rather than crashing
        } else {
          value = raw;
        }
      }

      row[colIndex] = value;
      colCursor = colIndex + 1;
    }

    if (row.some((cell) => cell.trim() !== "")) {
      rows.push(row);
      if (row.length > maxCols) maxCols = row.length;
      if (rows.length > MAX_IMPORT_ROWS + 50) {
        throw new ImportFileError(
          "too_many_rows",
          `This worksheet has more than ${MAX_IMPORT_ROWS.toLocaleString()} rows. Split it into smaller files and try again.`,
        );
      }
    }
  }

  // Normalize row lengths so mapping UI has a consistent column count.
  return rows.map((row) => {
    while (row.length < maxCols) row.push("");
    return row;
  });
}
