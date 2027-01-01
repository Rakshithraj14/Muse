import { describe, expect, it } from "vitest";
import { ImportFileError, MAX_IMPORT_FILE_BYTES, MAX_IMPORT_ROWS } from "./csv-parse";
import { readImportBytes } from "./import-file";
import { parseXlsxBytes } from "./xlsx-read";

const enc = (text: string) => new TextEncoder().encode(text);

async function deflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new CompressionStream("deflate-raw");
  const writer = stream.writable.getWriter();
  const writePromise = writer.write(new Uint8Array(data)).then(() => writer.close());
  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (!value) continue;
    chunks.push(value);
    total += value.byteLength;
  }
  await writePromise;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/** Builds a minimal valid ZIP file in memory for testing `.xlsx` parsing & failure paths. */
async function buildZip(
  files: Record<string, string | Uint8Array>,
  options?: { method?: 0 | 8; flags?: number },
): Promise<Uint8Array> {
  const method = options?.method ?? 8;
  const flags = options?.flags ?? 0;
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const [name, content] of Object.entries(files)) {
    const nameBytes = enc(name);
    const raw = typeof content === "string" ? enc(content) : content;
    const body = method === 8 ? await deflateRaw(raw) : raw;

    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, flags, true);
    lv.setUint16(8, method, true);
    lv.setUint32(18, body.length, true);
    lv.setUint32(22, raw.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, flags, true);
    cv.setUint16(10, method, true);
    cv.setUint32(20, body.length, true);
    cv.setUint32(24, raw.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);

    localParts.push(local, body);
    centralParts.push(central);
    offset += local.length + body.length;
  }

  const cdSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, Object.keys(files).length, true);
  ev.setUint16(10, Object.keys(files).length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);

  const all = [...localParts, ...centralParts, eocd];
  const total = all.reduce((sum, part) => sum + part.length, 0);
  const result = new Uint8Array(total);
  let cursor = 0;
  for (const part of all) {
    result.set(part, cursor);
    cursor += part.length;
  }
  return result;
}

const SAMPLE_WORKBOOK = {
  "xl/workbook.xml": `<?xml version="1.0"?>
    <workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
      <sheets>
        <sheet name="Exhibitors" sheetId="1" r:id="rId1"/>
        <sheet name="VIPs" sheetId="2" r:id="rId2"/>
      </sheets>
    </workbook>`,
  "xl/_rels/workbook.xml.rels": `<?xml version="1.0"?>
    <Relationships>
      <Relationship Id="rId1" Target="worksheets/sheet1.xml"/>
      <Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/>
    </Relationships>`,
  "xl/sharedStrings.xml": `<?xml version="1.0"?>
    <sst>
      <si><t>Full Name</t></si>
      <si><t>Email</t></si>
      <si><t>Company</t></si>
      <si><t>Phone</t></si>
      <si><r><t>Priya </t></r><r><t>Sharma</t></r></si>
      <si><t>priya@zenith.in</t></si>
      <si><t>Smith &amp; Co&#x2019;s</t></si>
    </sst>`,
  "xl/worksheets/sheet1.xml": `<?xml version="1.0"?>
    <worksheet><sheetData>
      <row r="1">
        <c r="A1" t="s"><v>0</v></c>
        <c r="B1" t="s"><v>1</v></c>
        <c r="C1" t="s"><v>2</v></c>
        <c r="D1" t="s"><v>3</v></c>
      </row>
      <row r="2">
        <c r="A2" t="s"><v>4</v></c>
        <c r="B2" t="s"><v>5</v></c>
        <c r="C2" t="s"><v>6</v></c>
        <c r="D2"><v>919845012345</v></c>
      </row>
      <row r="3">
        <c r="A3" t="inlineStr"><is><t>Asha Nair</t></is></c>
        <c r="C3" t="str"><f>UPPER("kora")</f><v>KORA</v></c>
        <c r="D3" t="e"><v>#N/A</v></c>
      </row>
    </sheetData></worksheet>`,
  "xl/worksheets/sheet2.xml": `<?xml version="1.0"?>
    <worksheet><sheetData>
      <row r="1"><c r="A1" t="inlineStr"><is><t>Name</t></is></c></row>
      <row r="2"><c r="A2" t="inlineStr"><is><t>VIP Guest</t></is></c></row>
    </sheetData></worksheet>`,
};

describe("parseXlsxBytes", () => {
  it("parses multi-sheet deflated xlsx with shared strings, rich text, entities, sparse refs, and formulas", async () => {
    const zip = await buildZip(SAMPLE_WORKBOOK);
    const sheet1 = await parseXlsxBytes(zip, 0);
    expect(sheet1.sheetNames).toEqual(["Exhibitors", "VIPs"]);
    expect(sheet1.rows).toEqual([
      ["Full Name", "Email", "Company", "Phone"],
      ["Priya Sharma", "priya@zenith.in", "Smith & Co’s", "919845012345"],
      ["Asha Nair", "", "KORA", ""],
    ]);

    const sheet2 = await parseXlsxBytes(zip, 1);
    expect(sheet2.sheetIndex).toBe(1);
    expect(sheet2.rows).toEqual([["Name"], ["VIP Guest"]]);
  });

  it("rejects empty and huge files", async () => {
    await expect(parseXlsxBytes(new Uint8Array(0))).rejects.toThrow(/empty/i);
    await expect(parseXlsxBytes(new Uint8Array(MAX_IMPORT_FILE_BYTES + 1))).rejects.toThrow(/limit is 5 MB/i);
  });

  it("rejects legacy .xls OLE files and corrupt zips", async () => {
    const ole = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]);
    await expect(parseXlsxBytes(ole)).rejects.toThrow(/\.xls/i);
    await expect(parseXlsxBytes(enc("not a zip at all"))).rejects.toThrow(/not a valid Excel/i);
  });

  it("rejects password-protected workbooks", async () => {
    const encryptedDir = await buildZip({ EncryptedPackage: "secret" });
    await expect(parseXlsxBytes(encryptedDir)).rejects.toThrow(/password-protected/i);

    const encryptedFlag = await buildZip(SAMPLE_WORKBOOK, { flags: 0x1 });
    await expect(parseXlsxBytes(encryptedFlag)).rejects.toThrow(/password-protected/i);
  });

  it("blocks zip bombs during streaming decompression", async () => {
    // 5 MB of repeated 'A' compresses to a tiny deflate payload (>100:1 ratio)
    const bombPayload = "A".repeat(5 * 1024 * 1024);
    const zip = await buildZip({
      "xl/workbook.xml": `<workbook><sheets><sheet name="S1" r:id="rId1"/></sheets></workbook>`,
      "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`,
      "xl/worksheets/sheet1.xml": `<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>${bombPayload}</t></is></c></row></sheetData></worksheet>`,
    });
    expect(zip.byteLength).toBeLessThan(20_000);
    await expect(parseXlsxBytes(zip)).rejects.toThrow(/expands too large/i);
  });

  it("rejects worksheets with more than MAX_IMPORT_ROWS data rows", async () => {
    const rowsXml: string[] = ['<row r="1"><c r="A1" t="inlineStr"><is><t>Name</t></is></c></row>'];
    for (let i = 2; i <= MAX_IMPORT_ROWS + 60; i++) {
      rowsXml.push(`<row r="${i}"><c r="A${i}" t="inlineStr"><is><t>U${i}</t></is></c></row>`);
    }
    const zip = await buildZip({
      "xl/workbook.xml": `<workbook><sheets><sheet name="Big" r:id="rId1"/></sheets></workbook>`,
      "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`,
      "xl/worksheets/sheet1.xml": `<worksheet><sheetData>${rowsXml.join("")}</sheetData></worksheet>`,
    });
    await expect(parseXlsxBytes(zip)).rejects.toThrow(/5,000 rows/i);
  });
});

describe("readImportBytes", () => {
  it("dispatches csv, xlsx, and rejects unsupported extensions", async () => {
    const csv = await readImportBytes("leads.csv", enc("Name,Email\nPriya,priya@zenith.in"));
    expect(csv.format).toBe("csv");
    expect(csv.headers).toEqual(["Name", "Email"]);

    const zip = await buildZip(SAMPLE_WORKBOOK);
    const xlsx = await readImportBytes("expo.xlsx", zip);
    expect(xlsx.format).toBe("xlsx");
    expect(xlsx.sheetNames).toEqual(["Exhibitors", "VIPs"]);

    await expect(readImportBytes("old.xls", enc("data"))).rejects.toBeInstanceOf(ImportFileError);
    await expect(readImportBytes("doc.pdf", enc("%PDF-1.4"))).rejects.toThrow(/not supported/i);
  });
});
