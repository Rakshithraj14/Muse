import { describe, expect, it } from "vitest";
import { ImportFileError, MAX_IMPORT_FILE_BYTES, MAX_IMPORT_ROWS, parseCsvBytes } from "./csv-parse";

const enc = (text: string) => new TextEncoder().encode(text);

describe("parseCsvBytes", () => {
  it("parses UTF-8 CSV with quotes, escaped quotes, and embedded newlines", () => {
    const csv = [
      "Name,Company,Notes",
      '"Priya Sharma","Smith, ""Jones"" & Co","Line 1',
      'Line 2"',
      "Rahul Verma,Zenith,Met at booth 4",
    ].join("\r\n");

    const result = parseCsvBytes(enc(csv));
    expect(result.encoding).toBe("utf-8");
    expect(result.delimiter).toBe(",");
    expect(result.warnings).toEqual([]);
    expect(result.rows).toEqual([
      ["Name", "Company", "Notes"],
      ["Priya Sharma", 'Smith, "Jones" & Co', "Line 1\r\nLine 2"],
      ["Rahul Verma", "Zenith", "Met at booth 4"],
    ]);
  });

  it("handles UTF-8 BOM, UTF-16LE BOM, and UTF-16BE BOM", () => {
    const sample = "Name,Email\nPriya,priya@zenith.in";
    const utf8Bom = new Uint8Array([0xef, 0xbb, 0xbf, ...enc(sample)]);
    expect(parseCsvBytes(utf8Bom).encoding).toBe("utf-8-bom");

    const utf16Le = new Uint8Array(2 + sample.length * 2);
    utf16Le[0] = 0xff;
    utf16Le[1] = 0xfe;
    for (let i = 0; i < sample.length; i++) {
      utf16Le[2 + i * 2] = sample.charCodeAt(i);
    }
    expect(parseCsvBytes(utf16Le)).toMatchObject({
      encoding: "utf-16le",
      rows: [
        ["Name", "Email"],
        ["Priya", "priya@zenith.in"],
      ],
    });

    const utf16Be = new Uint8Array(2 + sample.length * 2);
    utf16Be[0] = 0xfe;
    utf16Be[1] = 0xff;
    for (let i = 0; i < sample.length; i++) {
      utf16Be[2 + i * 2 + 1] = sample.charCodeAt(i);
    }
    expect(parseCsvBytes(utf16Be)).toMatchObject({
      encoding: "utf-16be",
      rows: [
        ["Name", "Email"],
        ["Priya", "priya@zenith.in"],
      ],
    });
  });

  it("auto-detects semicolon and tab delimiters", () => {
    const semi = parseCsvBytes(enc("Name;Phone;Email\nPriya;+919845012345;p@z.in"));
    expect(semi.delimiter).toBe(";");
    expect(semi.rows[1]).toEqual(["Priya", "+919845012345", "p@z.in"]);

    const tsv = parseCsvBytes(enc("Name\tPhone\tEmail\nPriya\t+919845012345\tp@z.in"));
    expect(tsv.delimiter).toBe("\t");
    expect(tsv.rows[1]).toEqual(["Priya", "+919845012345", "p@z.in"]);
  });

  it("falls back to windows-1252 with a warning on non-UTF-8 accented bytes", () => {
    // "Name,Company\nJosé,Café" encoded in Windows-1252 (é = 0xe9)
    const header = enc("Name,Company\nJos");
    const rest = enc(",Caf");
    const bytes = new Uint8Array([...header, 0xe9, ...rest, 0xe9]);
    const result = parseCsvBytes(bytes);
    expect(result.encoding).toBe("windows-1252");
    expect(result.rows[1]).toEqual(["José", "Café"]);
    expect(result.warnings.length).toBeGreaterThan(0);
    expect(result.warnings[0]).toMatch(/Windows-1252/i);
  });

  it("warns on unclosed quote instead of crashing", () => {
    const result = parseCsvBytes(enc('Name,Company\n"Priya,Zenith'));
    expect(result.warnings.some((w) => /not closed/i.test(w))).toBe(true);
  });

  it("rejects empty file", () => {
    expect(() => parseCsvBytes(new Uint8Array(0))).toThrowError(ImportFileError);
    expect(() => parseCsvBytes(new Uint8Array(0))).toThrow(/empty/i);
  });

  it("rejects huge files over the byte limit", () => {
    const huge = new Uint8Array(MAX_IMPORT_FILE_BYTES + 1);
    expect(() => parseCsvBytes(huge)).toThrow(/limit is 5 MB/i);
  });

  it("rejects files with too many rows", () => {
    const lines = ["Name,Email"];
    for (let i = 0; i < MAX_IMPORT_ROWS + 10; i++) {
      lines.push(`User ${i},u${i}@example.com`);
    }
    expect(() => parseCsvBytes(enc(lines.join("\n")))).toThrow(/5,000 rows/i);
  });

  it("rejects binary null bytes, PDF magic, JPEG magic, and control character spam", () => {
    expect(() => parseCsvBytes(new Uint8Array([65, 0, 66, 0, 67]))).toThrow(/binary/i);
    expect(() => parseCsvBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31]))).toThrow(/binary/i);
    expect(() => parseCsvBytes(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x01]))).toThrow(/binary/i);
    const controls = new Uint8Array(Array.from({ length: 100 }, (_, i) => (i % 2 === 0 ? 0x07 : 0x41)));
    expect(() => parseCsvBytes(controls)).toThrow(/could not be read as text/i);
  });
});
