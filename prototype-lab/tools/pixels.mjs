// Reading the pictures Chrome takes, and measuring colours, without a dependency.

import { inflateSync } from 'node:zlib';

const paeth = (a, b, c) => {
  const p = a + b - c;
  const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
};

/** A PNG from Chrome (8 bit, RGB or RGBA) as `{ width, height, data }` with three bytes a pixel. */
export function decode(png) {
  let [width, height, bytes] = [0, 0, 3];
  const parts = [];
  for (let at = 8; at < png.length;) {
    const size = png.readUInt32BE(at);
    const type = png.toString('latin1', at + 4, at + 8);
    const body = png.subarray(at + 8, at + 8 + size);
    if (type === 'IHDR') [width, height, bytes] = [body.readUInt32BE(0), body.readUInt32BE(4), body[9] === 6 ? 4 : 3];
    if (type === 'IDAT') parts.push(body);
    at += 12 + size;
  }
  const raw = inflateSync(Buffer.concat(parts));
  const stride = width * bytes;
  const data = new Uint8Array(width * height * 3);
  let above = new Uint8Array(stride);
  for (let y = 0; y < height; y += 1) {
    const start = y * (stride + 1);
    const filter = raw[start];
    const line = Uint8Array.from(raw.subarray(start + 1, start + 1 + stride));
    for (let i = 0; i < stride; i += 1) {
      const left = i >= bytes ? line[i - bytes] : 0;
      const corner = i >= bytes ? above[i - bytes] : 0;
      if (filter === 1) line[i] += left;
      else if (filter === 2) line[i] += above[i];
      else if (filter === 3) line[i] += (left + above[i]) >> 1;
      else if (filter === 4) line[i] += paeth(left, above[i], corner);
    }
    for (let x = 0; x < width; x += 1) for (let k = 0; k < 3; k += 1) data[(y * width + x) * 3 + k] = line[x * bytes + k];
    above = line;
  }
  return { width, height, data };
}

/** Share of pixels that differ by more than `least` in one channel. */
export function changed(a, b, least = 2) {
  let count = 0;
  for (let i = 0; i < a.data.length; i += 3) {
    if ([0, 1, 2].some((k) => Math.abs(a.data[i + k] - b.data[i + k]) > least)) count += 1;
  }
  return count / (a.data.length / 3);
}

/** The picture as if from further away: `cell` x `cell` pixels become one. An edge that the GPU has smoothed in another way is gone then. */
export function coarse({ width, height, data }, cell = 4) {
  const [w, h] = [Math.floor(width / cell), Math.floor(height / cell)];
  const sums = new Float32Array(w * h * 3);
  for (let y = 0; y < h * cell; y += 1) {
    for (let x = 0; x < w * cell; x += 1) {
      const at = (Math.floor(y / cell) * w + Math.floor(x / cell)) * 3;
      for (let k = 0; k < 3; k += 1) sums[at + k] += data[(y * width + x) * 3 + k];
    }
  }
  return { width: w, height: h, data: sums.map((sum) => sum / cell ** 2) };
}

/** The part of a picture inside `{ x, y, width, height }`, as far as that is on it. */
export function cut({ width, height, data }, box) {
  const [left, top] = [Math.max(0, Math.floor(box.x)), Math.max(0, Math.floor(box.y))];
  const [right, bottom] = [Math.min(width, Math.ceil(box.x + box.width)), Math.min(height, Math.ceil(box.y + box.height))];
  const rows = [];
  for (let y = top; y < bottom; y += 1) rows.push(data.subarray((y * width + left) * 3, (y * width + right) * 3));
  return { width: right - left, height: bottom - top, data: Buffer.concat(rows) };
}

const linear = (channel) => {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
};
const luminance = ([r, g, b]) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);

/** Contrast of two `[r, g, b]`, from 1 to 21. */
export function contrast(a, b) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

/** Lightness and the two colour axes of OKLab. */
export function oklab([red, green, blue]) {
  const [r, g, b] = [linear(red), linear(green), linear(blue)];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}
export const chroma = (rgb) => Math.hypot(...oklab(rgb).slice(1));
export const hex = (rgb) => `#${rgb.map((channel) => Math.round(channel).toString(16).padStart(2, '0')).join('')}`;

/** What colours a picture is made of: `[{ share, rgb }]`, the largest first. Colours that nearly are the same count as one. */
export function palette({ data }) {
  const bins = new Map();
  for (let i = 0; i < data.length; i += 3) {
    const bin = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
    let entry = bins.get(bin);
    if (!entry) bins.set(bin, entry = [0, 0, 0, 0]);
    entry[0] += 1;
    for (let k = 0; k < 3; k += 1) entry[k + 1] += data[i + k];
  }
  const total = data.length / 3;
  return [...bins.values()].map(([count, ...sum]) => ({ share: count / total, rgb: sum.map((value) => value / count) }))
    .sort((a, b) => b.share - a.share);
}
