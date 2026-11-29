import { NextResponse } from 'next/server';
import fs from 'node:fs/promises';
import path from 'node:path';

export async function GET(
  _req: Request,
  context: { params: Promise<{ filename: string }> }
) {
  const { filename } = await context.params;
  // Strict single-segment filename allowlist to prevent path traversal
  if (!/^[A-Za-z0-9_.-]+\.jpg$/i.test(filename)) {
    return NextResponse.json({ error: 'Invalid filename' }, { status: 400 });
  }

  const filePath = path.join(
    process.cwd(),
    'mock-data',
    'trips',
    'japan-autumn',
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
