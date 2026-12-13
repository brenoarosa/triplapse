#!/usr/bin/env node
/**
 * Sync canonical demo trip EXIF JPEGs from `mock-data/trips/<slug>/photos-with-exif/`
 * into `public/demo-trips/<slug>/` so Next.js static export (`output: 'export'`)
 * serves all 4 instant demo trips with zero backend API routes and zero duplicate
 * binary files committed to Git.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TRIPS_SRC = path.join(ROOT, 'mock-data', 'trips');
const PUBLIC_DEMO_DIR = path.join(ROOT, 'public', 'demo-trips');

const DEMO_SLUGS = [
  'japan-autumn',
  'italy-classic',
  'patagonia-roadtrip',
  'rio-weekend',
];

async function syncDemoAssets() {
  await fs.mkdir(PUBLIC_DEMO_DIR, { recursive: true });
  let copied = 0;
  let skipped = 0;

  for (const slug of DEMO_SLUGS) {
    const srcDir = path.join(TRIPS_SRC, slug, 'photos-with-exif');
    const dstDir = path.join(PUBLIC_DEMO_DIR, slug);
    await fs.mkdir(dstDir, { recursive: true });

    const entries = await fs.readdir(srcDir);
    const jpgs = entries.filter((name) => /\.jpe?g$/i.test(name));

    for (const filename of jpgs) {
      const srcFile = path.join(srcDir, filename);
      const dstFile = path.join(dstDir, filename);
      const srcStat = await fs.stat(srcFile);
      let needsCopy = true;

      try {
        const dstStat = await fs.stat(dstFile);
        if (dstStat.size === srcStat.size && dstStat.mtimeMs >= srcStat.mtimeMs) {
          needsCopy = false;
        }
      } catch {
        needsCopy = true;
      }

      if (needsCopy) {
        await fs.copyFile(srcFile, dstFile);
        copied++;
      } else {
        skipped++;
      }
    }
  }

  console.log(`[sync-demo-assets] Ready: ${copied} copied, ${skipped} up-to-date in public/demo-trips/`);
}

syncDemoAssets().catch((err) => {
  console.error('[sync-demo-assets] Failed:', err);
  process.exit(1);
});
