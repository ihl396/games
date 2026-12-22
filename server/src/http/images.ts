import type { UploadImageRequest } from '../../../shared/src/index';
import { HttpError } from './errors';

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const dimensions = (width: number, height: number) => width > 0 && height > 0 && width * height <= 40_000_000;
const crcTable = Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = (value & 1) ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});
function crc32(bytes: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function isPng(bytes: Buffer): boolean {
  if (!bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return false;
  let offset = 8;
  let header = false;
  let pixels = false;
  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const end = offset + 12 + length;
    if (end > bytes.length) return false;
    const kind = bytes.toString('ascii', offset + 4, offset + 8);
    if (crc32(bytes.subarray(offset + 4, end - 4)) !== bytes.readUInt32BE(end - 4)) return false;
    if (!header) {
      if (kind !== 'IHDR' || length !== 13 || !dimensions(bytes.readUInt32BE(offset + 8), bytes.readUInt32BE(offset + 12))) return false;
      const depths: Record<number, number[]> = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };
      if (!depths[bytes[offset + 17]!]?.includes(bytes[offset + 16]!) || bytes[offset + 18] !== 0 || bytes[offset + 19] !== 0 || bytes[offset + 20]! > 1) return false;
      header = true;
    } else if (kind === 'IHDR') return false;
    if (kind === 'IDAT' && length > 0) pixels = true;
    if (kind === 'IEND') return pixels && length === 0 && end === bytes.length;
    offset = end;
  }
  return false;
}
function isJpeg(bytes: Buffer): boolean {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return false;
  let offset = 2;
  let frame = false;
  let scan = false;
  while (offset < bytes.length) {
    if (bytes[offset++] !== 0xff) return false;
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (marker === 0xd9) return frame && scan && offset === bytes.length;
    if (marker === undefined || marker === 0 || marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7)) return false;
    if (offset + 2 > bytes.length) return false;
    const length = bytes.readUInt16BE(offset);
    if (length < 2 || offset + length > bytes.length) return false;
    if ([0xc0, 0xc1, 0xc2].includes(marker)) {
      if (length < 8 || !dimensions(bytes.readUInt16BE(offset + 5), bytes.readUInt16BE(offset + 3))) return false;
      frame = true;
    }
    offset += length;
    if (marker === 0xda) {
      if (!frame || length < 6) return false;
      const scanStart = offset;
      while (offset < bytes.length) {
        if (bytes[offset] !== 0xff) { offset++; continue; }
        const next = bytes[offset + 1];
        if (next === 0 || (next !== undefined && next >= 0xd0 && next <= 0xd7)) { offset += 2; continue; }
        break;
      }
      if (offset === scanStart) return false;
      scan = true;
    }
  }
  return false;
}
function isWebp(bytes: Buffer): boolean {
  if (bytes.length < 20 || bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WEBP' || bytes.readUInt32LE(4) + 8 !== bytes.length) return false;
  let offset = 12;
  let pixels = false;
  while (offset + 8 <= bytes.length) {
    const kind = bytes.toString('ascii', offset, offset + 4);
    const length = bytes.readUInt32LE(offset + 4);
    const start = offset + 8;
    const end = start + length;
    if (end > bytes.length) return false;
    if (kind === 'VP8 ') {
      if (pixels || length <= 10 || (bytes[start]! & 1) !== 0 || !bytes.subarray(start + 3, start + 6).equals(Buffer.from('9d012a', 'hex')) ||
          !dimensions(bytes.readUInt16LE(start + 6) & 0x3fff, bytes.readUInt16LE(start + 8) & 0x3fff)) return false;
      pixels = true;
    } else if (kind === 'VP8L') {
      if (pixels || length <= 5 || bytes[start] !== 0x2f) return false;
      const bits = bytes.readUInt32LE(start + 1);
      if ((bits >>> 29) !== 0 || !dimensions((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1)) return false;
      pixels = true;
    } else if (kind === 'VP8X') {
      if (length !== 10 || (bytes[start]! & 2) !== 0 || !dimensions(bytes.readUIntLE(start + 4, 3) + 1, bytes.readUIntLE(start + 7, 3) + 1)) return false;
    }
    offset = end + (length % 2);
  }
  return pixels && offset === bytes.length;
}

/** Validate container structure/signatures, not the caller's extension or browser MIME guess. */
export function imageExtension(upload: UploadImageRequest): string {
  if (upload.field !== 'image' || upload.bytes.byteLength === 0) throw new HttpError('BAD_REQUEST', 'An image is required in the image field');
  if (upload.bytes.byteLength > MAX_IMAGE_BYTES) throw new HttpError('BAD_REQUEST', 'Image exceeds the 5 MiB limit', 413);
  const bytes = Buffer.from(upload.bytes);
  if (upload.mimeType === 'image/png' && isPng(bytes)) return 'png';
  if (upload.mimeType === 'image/jpeg' && isJpeg(bytes)) return 'jpg';
  if (upload.mimeType === 'image/webp' && isWebp(bytes)) return 'webp';
  throw new HttpError('BAD_REQUEST', 'Image must be a valid JPEG, PNG or static WebP matching its content type');
}
