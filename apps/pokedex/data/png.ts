/**
 * A minimal PNG writer, used for the PWA icons and the missing-sprite placeholder.
 *
 * The app has no image dependency and no binary assets to copy an icon from, so the two install
 * icons (`public/icons/icon-192.png`, `icon-512.png`) and `public/sprites/missing.png` are drawn
 * here as RGBA pixels and encoded with Node's own zlib. 3x3 supersampling keeps the circle edges
 * clean without a rasterizer.
 */
import { deflateSync } from 'node:zlib';

/** Red of the top half, from the Poké Ball's own palette. */
const RED: readonly [number, number, number] = [227, 53, 13];
/** Off-white of the bottom half. */
const WHITE: readonly [number, number, number] = [245, 245, 245];
/** The band and outline. */
const INK: readonly [number, number, number] = [26, 26, 26];
/** The placeholder's grey. */
const GREY: readonly [number, number, number] = [160, 160, 160];

const CRC_TABLE: number[] = (() => {
  const table: number[] = [];
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 1) === 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const typeBytes = new TextEncoder().encode(type);
  const body = new Uint8Array(typeBytes.length + data.length);
  body.set(typeBytes);
  body.set(data, typeBytes.length);
  const out = new Uint8Array(body.length + 8);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(body, 4);
  view.setUint32(out.length - 4, crc32(body));
  return out;
}

/** Encodes RGBA pixels (row-major, 4 bytes per pixel) as a PNG. */
export function encodePng(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);
  for (let row = 0; row < height; row += 1) {
    raw[row * (stride + 1)] = 0; // filter: none
    raw.set(rgba.subarray(row * stride, (row + 1) * stride), row * (stride + 1) + 1);
  }
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header[8] = 8; // bit depth
  header[9] = 6; // colour type: RGBA
  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const parts = [
    signature,
    chunk('IHDR', header),
    chunk('IDAT', new Uint8Array(deflateSync(raw, { level: 9 }))),
    chunk('IEND', new Uint8Array(0)),
  ];
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** The colour at one point of the icon, or `null` where the pixel is transparent. */
function ballPixel(x: number, y: number, size: number): readonly [number, number, number] | null {
  const center = size / 2;
  const radius = size * 0.46;
  const dx = x - center;
  const dy = y - center;
  const distance = Math.hypot(dx, dy);
  if (distance > radius) {
    return null;
  }
  if (distance > radius * 0.9) {
    return INK; // outline
  }
  const band = size * 0.055;
  if (Math.abs(dy) <= band) {
    return INK; // the band across the middle
  }
  if (Math.hypot(dx, dy) <= radius * 0.3) {
    // the button: a dark ring with a light centre
    return Math.hypot(dx, dy) <= radius * 0.17 ? WHITE : INK;
  }
  return dy < 0 ? RED : WHITE;
}

/** Draws the app icon (a Poké Ball) at `size` pixels, 3x3 supersampled. */
export function pwaIcon(size: number): Uint8Array {
  const pixels = new Uint8Array(size * size * 4);
  const samples = 3;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let red = 0;
      let green = 0;
      let blue = 0;
      let hits = 0;
      for (let sy = 0; sy < samples; sy += 1) {
        for (let sx = 0; sx < samples; sx += 1) {
          const colour = ballPixel(
            x + (sx + 0.5) / samples,
            y + (sy + 0.5) / samples,
            size,
          );
          if (colour !== null) {
            red += colour[0];
            green += colour[1];
            blue += colour[2];
            hits += 1;
          }
        }
      }
      const at = (y * size + x) * 4;
      const total = samples * samples;
      if (hits === 0) {
        continue;
      }
      pixels[at] = Math.round(red / hits);
      pixels[at + 1] = Math.round(green / hits);
      pixels[at + 2] = Math.round(blue / hits);
      pixels[at + 3] = Math.round((hits / total) * 255);
    }
  }
  return encodePng(size, size, pixels);
}

/** Draws the placeholder a species with no downloadable sprite points at. */
export function placeholderSprite(size = 96): Uint8Array {
  const pixels = new Uint8Array(size * size * 4);
  const center = size / 2;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const distance = Math.hypot(x + 0.5 - center, y + 0.5 - center);
      const at = (y * size + x) * 4;
      if (distance > size * 0.42) {
        continue;
      }
      const ink = distance > size * 0.36;
      pixels[at] = ink ? INK[0] : GREY[0];
      pixels[at + 1] = ink ? INK[1] : GREY[1];
      pixels[at + 2] = ink ? INK[2] : GREY[2];
      pixels[at + 3] = 255;
    }
  }
  return encodePng(size, size, pixels);
}
