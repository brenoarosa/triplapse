import { NextResponse } from 'next/server';
import fs from 'node:fs/promises';
import path from 'node:path';

const ALLOWED_SLUGS = new Set([
  'japan-autumn',
  'italy-classic',
  'patagonia-roadtrip',
  'rio-weekend',
]);

export async function GET(
  _req: Request,
  context: { params: Promise<{ slug: string; filename: string }> }
) {
  const { slug, filename } = await context.params;
  if (!ALLOWED_SLUGS.has(slug) || !/^[A-Za-z0-9_.-]+\.jpg$/i.test(filename)) {
    return NextResponse.json({ error: 'Invalid demo photo request' }, { status: 400 });
  }

  const filePath = path.join(
    process.cwd(),
    'mock-data',
    'trips',
    slug,
    'photos-with-exif',
    filename
  );
  try {
    const bytes = await fs.readFile(filePath);
    return new NextResponse(bytes, {
      status: 200,
      headers: {
        'Content-Type': 'image/jpeg',
        'Cache-Control': 'public, max-age=3600',
      },
    });
  } catch {
    return NextResponse.json({ error: 'Demo photo not found' }, { status: 404 });
  }
}
