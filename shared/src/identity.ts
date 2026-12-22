import { LIMITS } from './constants';

export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_PATTERN = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/;
export function normaliseRoomCode(value: string): string { return value.trim().toUpperCase(); }
export function isRoomCode(value: string): boolean { return ROOM_CODE_PATTERN.test(value); }
/** Entropy and collision handling are supplied by the caller; this helper has no ambient randomness. */
export function generateRoomCode(randomIndex: (exclusiveMax: number) => number, existingCodes: readonly string[] = []): string {
  const occupied = new Set(existingCodes.map(normaliseRoomCode));
  for (let attempt = 0; attempt < 1_000; attempt++) {
    let code = '';
    for (let i = 0; i < LIMITS.roomCode; i++) {
      const index = randomIndex(ROOM_CODE_ALPHABET.length);
      if (!Number.isInteger(index) || index < 0 || index >= ROOM_CODE_ALPHABET.length) throw new RangeError('Room code entropy returned an invalid index');
      code += ROOM_CODE_ALPHABET[index];
    }
    if (!occupied.has(code)) return code;
  }
  throw new Error('Unable to generate a unique room code after 1000 attempts');
}
const nameSegments = new Intl.Segmenter('en', { granularity: 'grapheme' });
export function sanitiseName(value: string, kind: 'player' | 'team'): string {
  // Turn whitespace controls into spaces before removing all remaining control/format characters.
  // Also discard lone surrogates and the combining grapheme joiner (U+034F).
  const clean = value.replace(/\s+/gu, ' ').replace(/[\p{Cc}\p{Cf}\p{Cs}\u034F<>]/gu, '').trim().replace(/\s+/gu, ' ');
  const limit = kind === 'player' ? LIMITS.playerName : LIMITS.teamName;
  let result = '';
  let length = 0;
  for (const { segment } of nameSegments.segment(clean)) {
    const size = Array.from(segment).length;
    if (length + size > limit) break;
    result += segment;
    length += size;
  }
  return result.trimEnd();
}
export function nameKey(value: string): string { return value.toLocaleLowerCase('en-US'); }
