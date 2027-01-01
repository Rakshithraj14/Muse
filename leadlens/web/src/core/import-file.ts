import { ImportFileError, MAX_IMPORT_FILE_BYTES, parseCsvBytes, type CsvParseResult } from "./csv-parse";
import { isLegacyOle, isZipMagic, parseXlsxBytes } from "./xlsx-read";

export interface ParsedImportFile {
  fileName: string;
  format: "csv" | "xlsx";
  headers: string[];
  /** Data rows aligned to `headers.length`. */
  rows: string[][];
  /** Available sheets (1 entry for CSV, 1+ for XLSX). */
  sheetNames: string[];
  sheetIndex: number;
  encoding?: CsvParseResult["encoding"];
  warnings: string[];
}

export async function readImportFile(file: File, sheetIndex = 0): Promise<ParsedImportFile> {
  if (file.size === 0) {
    throw new ImportFileError("empty_file", "This file is empty. Choose a CSV or Excel (.xlsx) file with leads.");
  }
  if (file.size > MAX_IMPORT_FILE_BYTES) {
    const mb = (file.size / (1024 * 1024)).toFixed(1);
    throw new ImportFileError(
      "file_too_large",
      `This file is ${mb} MB. The limit is ${MAX_IMPORT_FILE_BYTES / (1024 * 1024)} MB. Split it into smaller files and try again.`,
    );
  }
  const buffer = await file.arrayBuffer();
  return readImportBytes(file.name, new Uint8Array(buffer), sheetIndex);
}

/** Parses uploaded CSV or XLSX bytes into normalized headers and data rows. */
export async function readImportBytes(
  fileName: string,
  bytes: Uint8Array,
  sheetIndex = 0,
): Promise<ParsedImportFile> {
  const lower = fileName.trim().toLowerCase();
  const isXlsxExt = lower.endsWith(".xlsx") || lower.endsWith(".xlsm");
  const isXlsExt = lower.endsWith(".xls");
  const isCsvExt = lower.endsWith(".csv") || lower.endsWith(".tsv") || lower.endsWith(".txt");

  if (isXlsExt || isLegacyOle(bytes)) {
    throw new ImportFileError(
      "legacy_xls",
      "Older .xls files and password-protected Excel files are not supported. Save the sheet as .xlsx or UTF-8 CSV and try again.",
    );
  }

  const looksLikeZip = isZipMagic(bytes);
  if (isXlsxExt || looksLikeZip) {
    const workbook = await parseXlsxBytes(bytes, sheetIndex);
    return toParsed(fileName, "xlsx", workbook.rows, workbook.sheetNames, workbook.sheetIndex, undefined, []);
  }

  if (!isCsvExt && lower.includes(".")) {
    throw new ImportFileError(
      "unsupported_format",
      `".${lower.split(".").pop()}" files are not supported. Upload a .csv or .xlsx file.`,
    );
  }

  const csv = parseCsvBytes(bytes);
  return toParsed(fileName, "csv", csv.rows, ["Sheet 1"], 0, csv.encoding, csv.warnings);
}

function toParsed(
  fileName: string,
  format: "csv" | "xlsx",
  allRows: string[][],
  sheetNames: string[],
  sheetIndex: number,
  encoding: CsvParseResult["encoding"] | undefined,
  warnings: string[],
): ParsedImportFile {
  const width = Math.max(...allRows.map((r) => r.length), 0);
  if (width === 0) {
    throw new ImportFileError("empty_sheet", "This file has no columns to import.");
  }

  const headerRow = allRows[0]!;
  const headers = Array.from({ length: width }, (_, i) => {
    const raw = (headerRow[i] ?? "").trim();
    return raw || `Column ${i + 1}`;
  });
  const rows = allRows.slice(1).map((row) =>
    Array.from({ length: width }, (_, i) => (row[i] ?? "").trim()),
  );

  const nextWarnings = [...warnings];
  if (rows.length === 0) {
    nextWarnings.push("This file only has a header row and no contact rows to import.");
  }

  return {
    fileName,
    format,
    headers,
    rows,
    sheetNames,
    sheetIndex,
    ...(encoding ? { encoding } : {}),
    warnings: nextWarnings,
  };
}
