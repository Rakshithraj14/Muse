/**
 * Runs the app's crop and preprocessing code plus Tesseract on a card photo.
 *
 *   npm run ocr-check -w web -- [photo] [x y width height]
 *
 * The photo defaults to leadlens/test-assets/card-1.jpg, which is local only; the
 * check is skipped when the file is missing. The region is in photo pixels and
 * defaults to the app's own crop frame, dragged up onto that card. The first run downloads the
 * English data. sharp stands in for the browser canvas and comes with wrangler.
 */
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { createWorker } from "tesseract.js";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("..", import.meta.url));
const load = async (path) =>
  (await runnerImport(resolve(root, path), { configFile: false, root, logLevel: "error" })).module;

const [photoArg, ...region] = process.argv.slice(2);
// npm runs scripts from web/; INIT_CWD is where the user typed the command.
const path = photoArg
  ? resolve(process.env.INIT_CWD ?? ".", photoArg)
  : resolve(root, "../test-assets/card-1.jpg");
if (!existsSync(path)) {
  console.log(`Skipped: ${path} does not exist.`);
  process.exit(0);
}

const { toPixels } = await load("src/core/crop.ts");
const { enhancePixels, ocrSize } = await load("src/core/preprocess.ts");
const { parseCardText } = await load("src/core/ocr-parse.ts");

// Applies the camera's rotation tag, as browsers do.
const { data: upright, info: size } = await sharp(path).rotate().toBuffer({ resolveWithObject: true });
const [x, y, width, height] = region.length === 4 ? region.map(Number) : [47, 362, 1082, 676];
const crop = toPixels({ x, y, width, height }, size);
const target = ocrSize(crop);

const { data } = await sharp(upright)
  .extract({ left: crop.x, top: crop.y, width: crop.width, height: crop.height })
  .resize(target.width, target.height, { kernel: "cubic" })
  .ensureAlpha()
  .raw()
  .toBuffer({ resolveWithObject: true });
enhancePixels(new Uint8ClampedArray(data.buffer, data.byteOffset, data.length));
const prepared = await sharp(data, { raw: { ...target, channels: 4 } }).png().toBuffer();

const worker = await createWorker("eng", undefined, { cachePath: tmpdir() });
for (const [label, image] of [["Full photo, untouched", upright], ["Cropped and enhanced", prepared]]) {
  const { text, confidence } = (await worker.recognize(image)).data;
  console.log(`--- ${label} (confidence ${confidence}%)\n${text.trim()}\n`);
  console.log("Fields:", parseCardText(text), "\n");
}
await worker.terminate();
