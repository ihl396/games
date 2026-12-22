import type { Locator } from '@playwright/test';

/** Decode the rendered SVG modules, not a title, link, or the expected URL.
 * The local join URL uses QR versions 1–5 with M correction; byte, numeric and
 * alphanumeric segments are decoded. Reed–Solomon correction is unnecessary
 * because the SVG modules are read losslessly rather than photographed. */
export async function decodeJoinQR(locator: Locator): Promise<string> {
  const cells = await locator.evaluate(svg => {
    const width = Number(svg.getAttribute('viewBox')?.split(' ')[2]);
    const size = width - 8;
    const cells = Array.from({ length: size }, () => Array<number>(size).fill(0));
    const path = svg.querySelector('path')?.getAttribute('d') ?? '';
    for (const match of path.matchAll(/M(\d+) (\d+)h1v1h-1z/g)) {
      const row = cells[Number(match[2]) - 4];
      if (row) row[Number(match[1]) - 4] = 1;
    }
    return cells;
  });
  return decodeModuleMatrix(cells);
}

export function decodeModuleMatrix(cells: number[][]): string {
  const size = cells.length;
  const version = (size - 17) / 4;
  if (!Number.isInteger(version) || version < 1 || version > 5) throw new Error(`QR decoder expected version 1–5 M; actual size=${size}, version=${version}`);
  const at = (row: number, col: number) => cells[row]?.[col] ?? 0;
  let format = 0;
  for (let i = 0; i < 15; i++) {
    const row = i < 6 ? i : i < 8 ? i + 1 : size - 15 + i;
    format |= at(row, 8) << i;
  }
  const unmasked = format ^ 0x5412;
  const level = unmasked >> 13;
  const mask = (unmasked >> 10) & 7;
  if (level !== 0) throw new Error(`QR expected correction M (0), actual ${level}`);
  const reserved = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const reserve = (r: number, c: number) => { if (r >= 0 && r < size && c >= 0 && c < size) reserved[r]![c] = true; };
  for (const [r, c] of [[0, 0], [0, size - 7], [size - 7, 0]]) for (let y = -1; y <= 7; y++) for (let x = -1; x <= 7; x++) reserve(r! + y, c! + x);
  for (let i = 0; i < size; i++) { reserve(6, i); reserve(i, 6); }
  for (let i = 0; i < 9; i++) { reserve(i, 8); reserve(8, i); reserve(size - 1 - i, 8); reserve(8, size - 1 - i); }
  // The format strip is 8 modules on the far edges, plus the fixed dark module.
  reserved[size - 9]![8] = false;
  reserved[8]![size - 9] = false;
  if (version > 1) for (let y = size - 9; y <= size - 5; y++) for (let x = size - 9; x <= size - 5; x++) reserve(y, x);
  const masks = [(r: number, c: number) => (r + c) % 2 === 0, (r: number) => r % 2 === 0,
    (_r: number, c: number) => c % 3 === 0, (r: number, c: number) => (r + c) % 3 === 0,
    (r: number, c: number) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
    (r: number, c: number) => (r * c) % 2 + (r * c) % 3 === 0,
    (r: number, c: number) => ((r * c) % 2 + (r * c) % 3) % 2 === 0,
    (r: number, c: number) => ((r + c) % 2 + (r * c) % 3) % 2 === 0];
  const bits: number[] = [];
  let upward = true;
  for (let column = size - 1; column > 0; column -= 2) {
    if (column === 6) column--;
    for (let y = 0; y < size; y++) {
      const row = upward ? size - 1 - y : y;
      for (const col of [column, column - 1]) if (!reserved[row]![col]) bits.push(at(row, col) ^ Number(masks[mask]!(row, col)));
    }
    upward = !upward;
  }
  const dataCounts = [0, 16, 28, 44, 64, 86];
  const blocks = version < 4 ? 1 : 2;
  const dataCount = dataCounts[version]!;
  const bytes = Array.from({ length: dataCount }, (_, i) => bits.slice(i * 8, i * 8 + 8).reduce((value, bit) => (value << 1) | bit, 0));
  const ordered: number[] = [];
  for (let block = 0; block < blocks; block++) for (let i = block; i < dataCount; i += blocks) ordered.push(bytes[i]!);
  const data = ordered.flatMap(byte => Array.from({ length: 8 }, (_, i) => (byte >> (7 - i)) & 1));
  let cursor = 0;
  const read = (length: number) => { if (cursor + length > data.length) throw new Error(`QR truncated at bit ${cursor}`); let value = 0; for (let i = 0; i < length; i++) value = (value << 1) | data[cursor++]!; return value; };
  const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
  let output = '';
  while (cursor + 4 <= data.length) {
    const mode = read(4);
    if (mode === 0) break;
    if (![1, 2, 4].includes(mode)) throw new Error(`Unsupported/corrupt QR segment mode ${mode} at bit ${cursor - 4}`);
    let count = read(mode === 4 ? 8 : mode === 2 ? 9 : 10);
    if (mode === 4) { const bytes: number[] = []; while (count--) bytes.push(read(8)); output += new TextDecoder().decode(new Uint8Array(bytes)); }
    if (mode === 2) { while (count >= 2) { const value = read(11); output += alphabet[Math.floor(value / 45)]! + alphabet[value % 45]!; count -= 2; } if (count) output += alphabet[read(6)]!; }
    if (mode === 1) { while (count >= 3) { output += String(read(10)).padStart(3, '0'); count -= 3; } if (count) output += String(read(count === 2 ? 7 : 4)).padStart(count, '0'); }
  }
  return output;
}
