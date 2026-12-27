import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const rootDir = fileURLToPath(new URL('..', import.meta.url));
const iconsDir = resolve(rootDir, 'public/icons');

// Precomputed CRC-32 lookup table for PNG chunks
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[n] = c >>> 0;
}

function crc32(buffer) {
  let c = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    c = crcTable[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lengthBuf = Buffer.alloc(4);
  lengthBuf.writeUInt32BE(data.length, 0);

  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);

  return Buffer.concat([lengthBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type: RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * (stride + 1);
    raw[rowOffset] = 0; // filter type: None
    rgba.copy(raw, rowOffset + 1, y * stride, (y + 1) * stride);
  }

  const idat = deflateSync(raw, { level: 9 });
  const iend = Buffer.alloc(0);

  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', iend),
  ]);
}

function clamp(v, min = 0, max = 1) {
  return v < min ? min : v > max ? max : v;
}

function roundedRectSdf(px, py, cx, cy, halfW, halfH, r) {
  const dx = Math.abs(px - cx) - (halfW - r);
  const dy = Math.abs(py - cy) - (halfH - r);
  const outside = Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
  const inside = Math.min(Math.max(dx, dy), 0);
  return outside + inside - r;
}

function pointToSegmentDist(px, py, ax, ay, bx, by) {
  const abx = bx - ax;
  const aby = by - ay;
  const lenSq = abx * abx + aby * aby;
  const t = lenSq === 0 ? 0 : clamp(((px - ax) * abx + (py - ay) * aby) / lenSq);
  const qx = ax + abx * t;
  const qy = ay + aby * t;
  return Math.hypot(px - qx, py - qy);
}

// Signed distance to a rounded triangle (negative inside)
function roundedTriangleSdf(px, py, ax, ay, bx, by, cx, cy, cornerRadius) {
  const d1 = pointToSegmentDist(px, py, ax, ay, bx, by);
  const d2 = pointToSegmentDist(px, py, bx, by, cx, cy);
  const d3 = pointToSegmentDist(px, py, cx, cy, ax, ay);
  const minDist = Math.min(d1, d2, d3);

  const s1 = (px - bx) * (ay - by) - (ax - bx) * (py - by);
  const s2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy);
  const s3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay);

  const hasNeg = s1 < 0 || s2 < 0 || s3 < 0;
  const hasPos = s1 > 0 || s2 > 0 || s3 > 0;
  const inside = !(hasNeg && hasPos);

  return (inside ? -minDist : minDist) - cornerRadius;
}

function blendPixel(dst, srcR, srcG, srcB, srcA) {
  const a = clamp(srcA);
  if (a <= 0) return dst;
  const invA = 1 - a;
  const outA = a + dst[3] * invA;
  if (outA <= 0) return [0, 0, 0, 0];
  return [
    (srcR * a + dst[0] * dst[3] * invA) / outA,
    (srcG * a + dst[1] * dst[3] * invA) / outA,
    (srcB * a + dst[2] * dst[3] * invA) / outA,
    outA,
  ];
}

function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const samples = size <= 16 ? 5 : size <= 48 ? 4 : 3;
  const invSamples = 1 / samples;
  const invSamplesSq = 1 / (samples * samples);

  const aaWidth = 1.0 / size;

  const drawPlay = (u, v, ox, oy, scale, radius) => {
    const ax = 0.38 * scale + 0.5 * (1 - scale) + ox;
    const ay = 0.27 * scale + 0.5 * (1 - scale) + oy;
    const bx = 0.38 * scale + 0.5 * (1 - scale) + ox;
    const by = 0.73 * scale + 0.5 * (1 - scale) + oy;
    const cx = 0.73 * scale + 0.5 * (1 - scale) + ox;
    const cy = 0.5 * scale + 0.5 * (1 - scale) + oy;
    return roundedTriangleSdf(u, v, ax, ay, bx, by, cx, cy, radius);
  };

  const alphaFromSdf = (sdf) => clamp(0.5 - sdf / (aaWidth * 1.15));

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumA = 0;

      for (let sy = 0; sy < samples; sy += 1) {
        const v = (y + (sy + 0.5) * invSamples) / size;
        for (let sx = 0; sx < samples; sx += 1) {
          const u = (x + (sx + 0.5) * invSamples) / size;

          let color = [0, 0, 0, 0];

          // Rounded dark obsidian square base
          const pad = size <= 16 ? 0.03 : 0.04;
          const half = 0.5 - pad;
          const cornerR = 0.23;
          const baseSdf = roundedRectSdf(u, v, 0.5, 0.5, half, half, cornerR);
          const baseAlpha = alphaFromSdf(baseSdf);

          if (baseAlpha > 0) {
            // Subtle dark slate vertical gradient
            const grad = clamp(v * 0.9 + u * 0.1);
            let bgR = (13 + 12 * (1 - grad)) / 255;
            let bgG = (16 + 14 * (1 - grad)) / 255;
            let bgB = (26 + 18 * (1 - grad)) / 255;

            // Subtle ambient glow from cyan (top-left) and rose-pink (bottom-right)
            const cyanGlow = Math.exp(-((u - 0.30) ** 2 + (v - 0.32) ** 2) / 0.11);
            const roseGlow = Math.exp(-((u - 0.72) ** 2 + (v - 0.68) ** 2) / 0.11);
            bgR = clamp(bgR + cyanGlow * 0.05 + roseGlow * 0.16);
            bgG = clamp(bgG + cyanGlow * 0.16 + roseGlow * 0.02);
            bgB = clamp(bgB + cyanGlow * 0.18 + roseGlow * 0.08);

            color = [bgR, bgG, bgB, baseAlpha];

            // Crisp outer edge highlight ring
            const borderThickness = size <= 16 ? 0.04 : 0.028;
            const ringAlpha = clamp(1 - Math.abs(baseSdf + borderThickness * 0.5) / (borderThickness * 0.75)) * 0.38;
            if (ringAlpha > 0) {
              const t = clamp(u * 0.7 + v * 0.3);
              const rR = (37 * (1 - t) + 254 * t) / 255;
              const rG = (244 * (1 - t) + 44 * t) / 255;
              const rB = (238 * (1 - t) + 85 * t) / 255;
              color = blendPixel(color, rR, rG, rB, ringAlpha * baseAlpha);
            }

            // TikTok-inspired cyan offset play layer (top-left shift)
            const offset = size <= 16 ? 0.05 : 0.042;
            const triScale = size <= 16 ? 1.05 : 0.98;
            const triCorner = size <= 16 ? 0.032 : 0.028;

            const cyanSdf = drawPlay(u, v, -offset, -offset * 0.75, triScale, triCorner);
            const cyanAlpha = alphaFromSdf(cyanSdf);
            if (cyanAlpha > 0) {
              color = blendPixel(color, 37 / 255, 244 / 255, 238 / 255, cyanAlpha * 0.96);
            }

            // TikTok-inspired rose-pink offset play layer (bottom-right shift)
            const roseSdf = drawPlay(u, v, offset, offset * 0.75, triScale, triCorner);
            const roseAlpha = alphaFromSdf(roseSdf);
            if (roseAlpha > 0) {
              color = blendPixel(color, 254 / 255, 44 / 255, 85 / 255, roseAlpha * 0.96);
            }

            // Crisp white primary play triangle
            const whiteSdf = drawPlay(u, v, 0, 0, triScale, triCorner);
            const whiteAlpha = alphaFromSdf(whiteSdf);
            if (whiteAlpha > 0) {
              color = blendPixel(color, 1, 1, 1, whiteAlpha);
            }
          }

          sumR += color[0] * color[3];
          sumG += color[1] * color[3];
          sumB += color[2] * color[3];
          sumA += color[3];
        }
      }

      const avgA = sumA * invSamplesSq;
      const idx = (y * size + x) * 4;
      if (avgA > 0) {
        const invA = 1 / sumA;
        rgba[idx] = Math.round(clamp(sumR * invA) * 255);
        rgba[idx + 1] = Math.round(clamp(sumG * invA) * 255);
        rgba[idx + 2] = Math.round(clamp(sumB * invA) * 255);
        rgba[idx + 3] = Math.round(clamp(avgA) * 255);
      } else {
        rgba[idx] = 0;
        rgba[idx + 1] = 0;
        rgba[idx + 2] = 0;
        rgba[idx + 3] = 0;
      }
    }
  }

  return encodePng(size, size, rgba);
}

function writeIcon(size) {
  const outPath = resolve(iconsDir, `icon-${size}.png`);
  mkdirSync(dirname(outPath), { recursive: true });
  const png = renderIcon(size);
  writeFileSync(outPath, png);
  console.log(`Generated ${outPath} (${size}x${size}, ${png.length} bytes)`);
}

for (const size of [16, 48, 128]) {
  writeIcon(size);
}
