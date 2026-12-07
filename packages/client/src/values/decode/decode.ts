// "Decode as": a value shown decoded on request, never on its own; the raw value stays as it is. Decoding runs in
// the browser on the bytes the API returned. Decompressed output is read in chunks and cut at a limit, so a small
// value that expands to gigabytes (a zip bomb) cannot take the tab down.

export type DecodeKind = 'gzip' | 'deflate' | 'deflate-raw' | 'brotli' | 'base64' | 'hex';

const LABELS: Record<DecodeKind, string> = {
  gzip: 'gzip',
  deflate: 'deflate (zlib)',
  'deflate-raw': 'raw deflate',
  brotli: 'brotli',
  base64: 'base64',
  hex: 'hex',
};

/** Bytes of decoded output shown at most */
export const MAX_DECODED_BYTES = 10 * 1024 * 1024;

const COMPRESSED: readonly DecodeKind[] = ['gzip', 'deflate', 'deflate-raw', 'brotli'];

/** If this browser can decompress the format (brotli is not in every browser) */
function supported(kind: DecodeKind): boolean {
  if (!COMPRESSED.includes(kind)) return true;
  if (typeof DecompressionStream === 'undefined') return false;
  try {
    new DecompressionStream(kind as CompressionFormat);
    return true;
  } catch {
    return false;
  }
}

/** The formats this browser decodes, for a select */
export function decodeOptions(): { value: DecodeKind; label: string }[] {
  return (Object.keys(LABELS) as DecodeKind[]).filter(supported).map((kind) => ({ value: kind, label: LABELS[kind] }));
}

export function decodeLabel(kind: DecodeKind): string {
  return LABELS[kind];
}

export interface Decoded {
  bytes: Uint8Array;
  /** true if the output went on after `limit` bytes: only the first `limit` are in `bytes` */
  truncated: boolean;
}

/** Decodes the bytes; rejects with an Error that says why if they are not in the format */
export async function decode(bytes: Uint8Array, kind: DecodeKind, limit = MAX_DECODED_BYTES): Promise<Decoded> {
  switch (kind) {
    case 'base64':
      return { bytes: decodeBase64(bytes), truncated: false };
    case 'hex':
      return { bytes: decodeHex(bytes), truncated: false };
    default:
      return decompress(bytes, kind, limit);
  }
}

async function decompress(bytes: Uint8Array, kind: DecodeKind, limit: number): Promise<Decoded> {
  const input = new ReadableStream<BufferSource>({
    start(controller) {
      // the bytes come from atob or a TextEncoder, never from a SharedArrayBuffer
      controller.enqueue(bytes as Uint8Array<ArrayBuffer>);
      controller.close();
    },
  });
  const reader = input.pipeThrough(new DecompressionStream(kind as CompressionFormat)).getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  let truncated = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (length + value.length > limit) {
        chunks.push(value.subarray(0, limit - length));
        length = limit;
        truncated = true;
        await reader.cancel();
        break;
      }
      chunks.push(value);
      length += value.length;
    }
  } catch {
    throw new Error(`The value is not ${LABELS[kind]} data, or it is cut off.`);
  }
  const output = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }
  return { bytes: output, truncated };
}

const ascii = (bytes: Uint8Array) => String.fromCharCode(...bytes);

/** Standard and URL-safe base64; white space is ignored, the padding is optional */
function decodeBase64(bytes: Uint8Array): Uint8Array {
  let text = '';
  for (let index = 0; index < bytes.length; index += 0x8000) text += ascii(bytes.subarray(index, index + 0x8000));
  text = text.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(text) || text.replace(/=+$/, '').length % 4 === 1) {
    throw new Error('The value is not base64 text.');
  }
  const padded = text.replace(/=+$/, '').padEnd(Math.ceil(text.replace(/=+$/, '').length / 4) * 4, '=');
  return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
}

/** Hex digits, two per byte; white space is ignored, "0x" in front too */
function decodeHex(bytes: Uint8Array): Uint8Array {
  let text = '';
  for (let index = 0; index < bytes.length; index += 0x8000) text += ascii(bytes.subarray(index, index + 0x8000));
  text = text.replace(/\s+/g, '').replace(/^0x/i, '');
  if (!/^(?:[0-9a-fA-F]{2})*$/.test(text)) throw new Error('The value is not hex text.');
  const output = new Uint8Array(text.length / 2);
  for (let index = 0; index < output.length; index++) {
    output[index] = Number.parseInt(text.slice(index * 2, index * 2 + 2), 16);
  }
  return output;
}
