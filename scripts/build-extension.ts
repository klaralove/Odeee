import { build as viteBuild } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import * as esbuild from 'esbuild';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';

const ROOT = process.cwd();
const OUT_DIR = path.resolve(ROOT, 'extension');

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function generateExtensionIconPng(size: number): Buffer {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const radius = size * 0.24;
  const border = Math.max(1.5, size * 0.08);

  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0;
    for (let x = 0; x < size; x++) {
      const idx = rowStart + 1 + x * 4;
      const dx = Math.max(radius - x, 0, x - (size - 1 - radius));
      const dy = Math.max(radius - y, 0, y - (size - 1 - radius));
      const dist = Math.sqrt(dx * dx + dy * dy);
      const inside = dist <= radius;

      if (!inside) {
        raw[idx] = 0;
        raw[idx + 1] = 0;
        raw[idx + 2] = 0;
        raw[idx + 3] = 0;
        continue;
      }

      const isOutline =
        dist >= radius - border ||
        x < border ||
        x > size - 1 - border ||
        y < border ||
        y > size - 1 - border;

      const nx = x / size;
      const ny = y / size;
      const leftEye = (nx - 0.36) ** 2 + (ny - 0.42) ** 2 <= 0.0055;
      const rightEye = (nx - 0.64) ** 2 + (ny - 0.42) ** 2 <= 0.0055;
      const smileDist = Math.abs(ny - (0.62 + 0.35 * (nx - 0.5) ** 2));
      const isSmile = nx >= 0.34 && nx <= 0.66 && smileDist <= 0.045;

      if (isOutline || leftEye || rightEye || isSmile) {
        // Black #111111
        raw[idx] = 17;
        raw[idx + 1] = 17;
        raw[idx + 2] = 17;
        raw[idx + 3] = 255;
      } else {
        // Yellow #FFE600
        raw[idx] = 255;
        raw[idx + 1] = 230;
        raw[idx + 2] = 0;
        raw[idx + 3] = 255;
      }
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw);
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

async function buildExtension() {
  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });

  // 1. Build sidepanel.html + React/Tailwind bundle via Vite
  await viteBuild({
    configFile: false,
    root: ROOT,
    base: './',
    plugins: [react(), tailwindcss()],
    build: {
      outDir: OUT_DIR,
      emptyOutDir: false,
      rollupOptions: {
        input: path.resolve(ROOT, 'sidepanel.html'),
      },
    },
    logLevel: 'warn',
  });

  // 2. Bundle background service worker and content script with esbuild
  await esbuild.build({
    entryPoints: [path.resolve(ROOT, 'src/extension/background.ts')],
    outfile: path.resolve(OUT_DIR, 'background.js'),
    bundle: true,
    format: 'esm',
    target: 'chrome120',
  });

  await esbuild.build({
    entryPoints: [path.resolve(ROOT, 'src/extension/content.ts')],
    outfile: path.resolve(OUT_DIR, 'content.js'),
    bundle: true,
    format: 'iife',
    target: 'chrome120',
  });

  // 3. Copy manifest, content.css, and PDF.js worker
  fs.copyFileSync(
    path.resolve(ROOT, 'src/extension/manifest.json'),
    path.resolve(OUT_DIR, 'manifest.json')
  );
  fs.copyFileSync(
    path.resolve(ROOT, 'src/extension/content.css'),
    path.resolve(OUT_DIR, 'content.css')
  );

  const pdfWorkerSrc = path.resolve(ROOT, 'node_modules/pdfjs-dist/build/pdf.worker.min.mjs');
  if (fs.existsSync(pdfWorkerSrc)) {
    fs.copyFileSync(pdfWorkerSrc, path.resolve(OUT_DIR, 'pdf.worker.min.mjs'));
  }

  // 4. Generate extension PNG icons
  const iconsDir = path.resolve(OUT_DIR, 'icons');
  fs.mkdirSync(iconsDir, { recursive: true });
  for (const size of [16, 48, 128]) {
    fs.writeFileSync(path.resolve(iconsDir, `icon${size}.png`), generateExtensionIconPng(size));
  }

  console.log('Built Chrome Extension (MV3) successfully to extension/');
}

buildExtension().catch((err) => {
  console.error('Failed to build Chrome extension:', err);
  process.exit(1);
});
