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
  context: { params: Promise<{ slug: string }> }
) {
  const { slug } = await context.params;
  if (!ALLOWED_SLUGS.has(slug)) {
    return NextResponse.json({ error: 'Invalid demo trip slug' }, { status: 400 });
  }

  const filePath = path.join(
    process.cwd(),
    'mock-data',
    'trips',
    slug,
    'timeline-android.json'
  );
  try {
    const content = await fs.readFile(filePath, 'utf-8');
    return new NextResponse(content, {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'public, max-age=3600',
      },
    });
  } catch {
    return NextResponse.json({ error: 'Demo timeline not found' }, { status: 404 });
  }
}
