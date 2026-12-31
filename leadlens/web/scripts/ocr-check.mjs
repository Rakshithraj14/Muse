/**
 * Runs the app's own reading steps (find card, turn, enhance, OCR, parse) on card photos.
 *
 *   npm run ocr-check -w web                      both test cards, checked against expected.json
 *   npm run ocr-check -w web -- --turns           also with each photo turned by 90, 180 and 270
 *   npm run ocr-check -w web -- photo.jpg [...]   other photos, printed only
 *
 * Each photo is read whole and through the app's default crop frame. The test cards are
 * private, so they and expected.json (fields by file name) stay in the gitignored
 * leadlens/test-assets, and are skipped when missing. Exits with 1 if a checked field is
 * wrong or a photo cannot be read. The first run downloads the English data. sharp only decodes and encodes, in place of the browser
 * canvas, and comes with wrangler.
 */
import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { createWorker } from "tesseract.js";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("..", import.meta.url));
const load = async (path) =>
  (await runnerImport(resolve(root, path), { configFile: false, root, logLevel: "error" })).module;

const { startingFrame, toPixels } = await load("src/core/crop.ts");
const { locateCard } = await load("src/core/card-locate.ts");
const { cropGray, rotateGray, toGray } = await load("src/core/gray-image.ts");
const { linesFromBlocks } = await load("src/core/ocr-lines.ts");
const { readCard, TESSERACT_PARAMETERS } = await load("src/core/read-card.ts");

const assets = resolve(root, "../test-assets");
const expectedPath = resolve(assets, "expected.json");
const expected = existsSync(expectedPath) ? JSON.parse(readFileSync(expectedPath, "utf8")) : {};

const args = process.argv.slice(2);
const turns = args.includes("--turns") ? [0, 90, 180, 270] : [0];
const given = args.filter((arg) => !arg.startsWith("--"));
// npm runs scripts from web/; INIT_CWD is where the user typed the command.
const paths = given.length
  ? given.map((path) => resolve(process.env.INIT_CWD ?? ".", path))
  : ["card-1.jpg", "card-2.jpg"].map((name) => resolve(assets, name));

/** As in photoFromFile: camera rotation tag applied, transparency on white, long edge 2000. */
async function openPhoto(path) {
  const { data, info } = await sharp(path)
    .rotate()
    .flatten({ background: "#fff" })
    .resize({ width: 2000, height: 2000, fit: "inside", withoutEnlargement: true })
    .toColourspace("srgb")
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return toGray(data, info);
}

const jobs = [];
let failed = false;
for (const path of paths) {
  if (!existsSync(path)) {
    console.log(`Skipped: ${path} does not exist.`);
    failed ||= given.length > 0;
    continue;
  }
  const photo = await openPhoto(path);
  for (const turn of turns) {
    const turned = rotateGray(photo, turn);
    const frame = toPixels(startingFrame(turned, locateCard(turned)).rect, turned);
    const name = basename(path);
    jobs.push({ name, turn, view: "whole photo", image: turned });
    jobs.push({ name, turn, view: "default crop", image: cropGray(turned, frame) });
  }
}

async function runJob(worker, { name, turn, view, image }) {
  const started = performance.now();
  let passes = 0;
  const result = await readCard(image, async (gray, pass) => {
    passes++;
    const { width, height } = gray;
    const png = await sharp(gray.data, { raw: { width, height, channels: 1 } }).png().toBuffer();
    const { data } = await worker.recognize(png, {}, { blocks: true });
    const lines = linesFromBlocks(data.blocks);
    if (process.env.OCR_DEBUG) {
      const text = lines.map(({ words }) =>
        words.map((word) => `${word.text}/${Math.round(word.confidence)}`).join(" "),
      );
      console.log(`[${name} ${turn} ${view}] ${pass} ${width}x${height}\n${text.join("\n")}\n`);
    }
    return lines;
  });

  const seconds = ((performance.now() - started) / 1000).toFixed(1);
  const report = [
    `--- ${name}, photo turned ${turn}, ${view}`,
    `    card ${result.located ? "found" : "not found"}, text turned ${result.turn}, ${passes} passes, ${seconds}s`,
  ];
  const wanted = expected[name];
  for (const [key, value] of Object.entries(result.fields)) {
    const wrong = wanted && !same(key, value, wanted[key] ?? "");
    failed ||= Boolean(wrong);
    const mark = !wanted ? " " : wrong ? "x" : "ok";
    const note = wrong ? `   expected ${wanted[key] || "(empty)"}` : "";
    report.push(
      `${mark.padStart(3)} ${key.padEnd(8)} ${value || "(empty)"}  [${Math.round(result.confidence[key])}%]${note}`,
    );
  }
  console.log(`${report.join("\n")}\n`);
}

function same(key, a, b) {
  return key === "phone" ? a.replace(/[^\d+]/g, "") === b.replace(/[^\d+]/g, "") : a === b;
}

// Three at a time: each engine needs a core and about 150 MB.
const queue = jobs.values();
await Promise.all(
  Array.from({ length: Math.min(3, jobs.length) }, async () => {
    const worker = await createWorker("eng", undefined, { cachePath: tmpdir() });
    try {
      await worker.setParameters(TESSERACT_PARAMETERS);
      for (const job of queue) await runJob(worker, job);
    } finally {
      await worker.terminate();
    }
  }),
);
process.exitCode = failed ? 1 : 0;
