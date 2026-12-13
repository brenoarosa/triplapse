import type JSZip from 'jszip';

export class ZipLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ZipLimitError';
  }
}

/**
 * Determine byte length of a File, Blob, Uint8Array, or ArrayBuffer before parsing.
 */
export function getBinaryInputSize(input: File | Blob | Uint8Array | ArrayBuffer): number {
  if (input instanceof ArrayBuffer) return input.byteLength;
  if (input instanceof Uint8Array) return input.byteLength;
  return input.size;
}

/**
 * Read the declared uncompressed size from JSZip's central-directory metadata when available.
 * Used as an O(1) pre-check before starting decompression (never trusted alone).
 */
export function getZipEntryDeclaredSize(entry: JSZip.JSZipObject): number | null {
  const internal = entry as unknown as { _data?: { uncompressedSize?: unknown } };
  const raw = internal._data?.uncompressedSize;
  return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? raw : null;
}

interface JSZipStreamHelper {
  on(event: 'data', cb: (chunk: Uint8Array) => void): this;
  on(event: 'error', cb: (err: unknown) => void): this;
  on(event: 'end', cb: () => void): this;
  resume(): this;
  pause(): this;
}

interface JSZipObjectWithStream extends JSZip.JSZipObject {
  internalStream?: (type: 'uint8array') => JSZipStreamHelper;
}

/**
 * Decompress a JSZip entry via streaming with a hard byte ceiling so zip bombs
 * (even with forged central-directory sizes) abort before exhausting browser memory.
 */
export async function readZipEntryUint8ArrayBounded(
  entry: JSZip.JSZipObject,
  maxBytes: number,
  label = entry.name
): Promise<Uint8Array> {
  if (maxBytes <= 0) {
    throw new ZipLimitError(`ZIP size budget exhausted before reading "${label}".`);
  }

  const declared = getZipEntryDeclaredSize(entry);
  if (declared !== null && declared > maxBytes) {
    throw new ZipLimitError(
      `ZIP entry "${label}" exceeds the maximum allowed uncompressed size (${maxBytes} bytes).`
    );
  }

  const streamable = entry as JSZipObjectWithStream;
  if (typeof streamable.internalStream !== 'function') {
    const bytes = await entry.async('uint8array');
    if (bytes.byteLength > maxBytes) {
      throw new ZipLimitError(
        `ZIP entry "${label}" exceeded the maximum allowed uncompressed size (${maxBytes} bytes).`
      );
    }
    return bytes;
  }

  const stream = streamable.internalStream('uint8array');

  return new Promise<Uint8Array>((resolve, reject) => {
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    let settled = false;

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      chunks.length = 0;
      try {
        stream.pause();
      } catch {
        // Ignore pause errors on closed stream
      }
      reject(err);
    };

    stream
      .on('data', (chunk: Uint8Array) => {
        if (settled) return;
        totalBytes += chunk.byteLength;
        if (totalBytes > maxBytes) {
          fail(
            new ZipLimitError(
              `ZIP entry "${label}" exceeded the maximum allowed uncompressed size (${maxBytes} bytes).`
            )
          );
          return;
        }
        chunks.push(chunk);
      })
      .on('error', (err: unknown) => {
        fail(err instanceof Error ? err : new Error(String(err)));
      })
      .on('end', () => {
        if (settled) return;
        settled = true;
        const out = new Uint8Array(totalBytes);
        let offset = 0;
        for (const chunk of chunks) {
          out.set(chunk, offset);
          offset += chunk.byteLength;
        }
        chunks.length = 0;
        resolve(out);
      })
      .resume();
  });
}

/**
 * Decode a bounded UTF-8 text entry from a JSZip archive.
 */
export async function readZipEntryTextBounded(
  entry: JSZip.JSZipObject,
  maxBytes: number,
  label = entry.name
): Promise<string> {
  const bytes = await readZipEntryUint8ArrayBounded(entry, maxBytes, label);
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}
