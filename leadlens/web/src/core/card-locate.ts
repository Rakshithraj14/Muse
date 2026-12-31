import { toPixels, type Rect } from "./crop";
import { resizeGray, type GrayImage } from "./gray-image";
import { fitWithin } from "./image";

/** Long edge of the small copy the search runs on. */
const SEARCH_EDGE = 240;
/**
 * Smaller bright shapes are more likely a label or a reflection than the card. A card
 * held far from the camera still covers about 4%.
 */
const MIN_AREA = 0.03;
/** Anything larger is the table around a dark card, or a photo already cropped to the card. */
const MAX_AREA = 0.9;
/** Share of its bounding box a card fills when it is roughly level. */
const MIN_FILL = 0.8;
/** Long edge over short edge. Cards are 1.54 to 1.75 and badges 1.33 to 1.5. */
const MIN_RATIO = 1.25;
const MAX_RATIO = 2;
/** The paper must be clearly brighter than what surrounds it. */
const MIN_CONTRAST = 40;
/** Trimmed from each side, to lose the edge of a slightly tilted card. */
const INSET = 0.012;

/**
 * Finds a light card lying on a darker surface, so that wood grain or leather around
 * it is not read as text. Returns null unless one clear, card-shaped area stands out;
 * the caller then keeps the whole image, because a wrong crop would lose details.
 */
export function locateCard(image: GrayImage): Rect | null {
  const small = resizeGray(image, fitWithin(image, SEARCH_EDGE));
  const threshold = otsuThreshold(small.data);
  if (threshold === null) return null;
  // With a dark floor, a wooden table and a white card, the first split only parts the
  // table from the floor. Splitting the lighter part again parts the card from the table.
  const higher = otsuThreshold(small.data.filter((value) => value > threshold));
  const box = findCard(small, threshold) ?? (higher === null ? null : findCard(small, higher));
  if (!box) return null;

  const scaleX = image.width / small.width;
  const scaleY = image.height / small.height;
  const inset = INSET * Math.max(box.width, box.height);
  return toPixels(
    {
      x: (box.x + inset) * scaleX,
      y: (box.y + inset) * scaleY,
      width: (box.width - 2 * inset) * scaleX,
      height: (box.height - 2 * inset) * scaleY,
    },
    image,
  );
}

/** The largest area brighter than the threshold, if it has the size and shape of a card. */
function findCard(small: GrayImage, threshold: number): Rect | null {
  const { box, count } = largestBrightArea(small, threshold);
  const ratio = Math.max(box.width, box.height) / Math.min(box.width, box.height);
  const isCard =
    count >= small.data.length * MIN_AREA &&
    box.width * box.height <= small.data.length * MAX_AREA &&
    edgesTouched(box, small) < 2 &&
    count >= box.width * box.height * MIN_FILL &&
    ratio >= MIN_RATIO &&
    ratio <= MAX_RATIO;
  return isCard ? box : null;
}

/** A light area against two or more edges is likely one panel of a card that fills the photo. */
function edgesTouched(box: Rect, { width, height }: GrayImage): number {
  return [box.x <= 1, box.y <= 1, box.x + box.width >= width - 1, box.y + box.height >= height - 1]
    .filter(Boolean).length;
}

/** Brightness that best splits the image in two, or null if the halves are too alike. */
function otsuThreshold(data: Uint8ClampedArray): number | null {
  const histogram = new Uint32Array(256);
  let sum = 0;
  for (const value of data) {
    histogram[value]!++;
    sum += value;
  }

  let best = { spread: 0, threshold: 0, contrast: 0 };
  let darkCount = 0;
  let darkSum = 0;
  for (let value = 0; value < 255; value++) {
    darkCount += histogram[value]!;
    darkSum += value * histogram[value]!;
    const lightCount = data.length - darkCount;
    if (!darkCount || !lightCount) continue;
    const contrast = (sum - darkSum) / lightCount - darkSum / darkCount;
    const spread = darkCount * lightCount * contrast ** 2;
    if (spread > best.spread) best = { spread, threshold: value, contrast };
  }
  return best.contrast >= MIN_CONTRAST ? best.threshold : null;
}

/** Bounding box of the largest connected area above the threshold, counting print inside it. */
function largestBrightArea({ data, width, height }: GrayImage, threshold: number) {
  const seen = new Uint8Array(data.length);
  let best = { box: { x: 0, y: 0, width: 1, height: 1 }, count: 0 };

  for (let start = 0; start < data.length; start++) {
    if (seen[start] || data[start]! <= threshold) continue;
    seen[start] = 1;
    const queue = [start];
    // Leftmost and rightmost bright pixel per row: the span between them is the shape.
    const left = new Int32Array(height).fill(width);
    const right = new Int32Array(height).fill(-1);
    for (let i = queue.pop(); i !== undefined; i = queue.pop()) {
      const x = i % width;
      const y = (i - x) / width;
      left[y] = Math.min(left[y]!, x);
      right[y] = Math.max(right[y]!, x);
      for (const next of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) {
        if (next < 0 || next >= data.length || seen[next] || data[next]! <= threshold) continue;
        seen[next] = 1;
        queue.push(next);
      }
    }

    const rows = [...left.keys()].filter((y) => right[y]! >= 0);
    const count = rows.reduce((total, y) => total + right[y]! - left[y]! + 1, 0);
    if (count <= best.count) continue;
    const x = Math.min(...rows.map((y) => left[y]!));
    const y = rows[0]!;
    best = {
      box: {
        x,
        y,
        width: Math.max(...rows.map((row) => right[row]!)) - x + 1,
        height: rows.at(-1)! - y + 1,
      },
      count,
    };
  }
  return best;
}
