import encodeQR from "qr";

export interface QrShape {
  /** Width and height in modules, with the empty border. */
  size: number;
  /** SVG path of the dark modules, one unit each. */
  path: string;
}

/** Four modules, which readers need to tell the code from what is around it. */
const BORDER = 4;

export function qrShape(text: string): QrShape {
  const modules = encodeQR(text, "raw", { ecc: "medium", border: BORDER });
  let path = "";
  for (const [y, row] of modules.entries()) {
    for (let x = 0; x < row.length; x++) {
      if (!row[x]) continue;
      let end = x;
      while (row[end]) end++;
      path += `M${x} ${y}h${end - x}v1h${x - end}z`;
      x = end;
    }
  }
  return { size: modules.length, path };
}
