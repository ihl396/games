import { describe, expect, it } from 'vitest';
import { LIMITS, nameKey, sanitiseName } from './index';

describe.each(['player', 'team'] as const)('%s name canonicalisation', kind => {
  const limit = kind === 'player' ? LIMITS.playerName : LIMITS.teamName;

  it('trims whitespace exposed by truncation and retains the canonical uniqueness key', () => {
    const prefix = 'a'.repeat(limit - 1);
    const result = sanitiseName(`${prefix} xy`, kind);
    expect(result).toBe(prefix);
    expect(nameKey(result)).toBe(nameKey(sanitiseName(prefix, kind)));
    expect(sanitiseName('abcdefghijklmnopqrs xy', 'player')).toBe('abcdefghijklmnopqrs');
  });

  it('keeps whole graphemes within the code-point limit', () => {
    for (const grapheme of ['e\u0301', '👍🏽', '🇨🇦', '1\uFE0F\u20E3']) {
      const size = Array.from(grapheme).length;
      const fits = 'a'.repeat(limit - size);
      const exceeds = `${fits}a`;
      expect(sanitiseName(`${fits}${grapheme}tail`, kind)).toBe(`${fits}${grapheme}`);
      expect(sanitiseName(`${exceeds}${grapheme}tail`, kind)).toBe(exceeds);
    }
    expect(sanitiseName(`${'a'.repeat(limit - 1)}🎅tail`, kind)).toBe(`${'a'.repeat(limit - 1)}🎅`);
    expect(sanitiseName(`${'a'.repeat(limit)}\u200D\u034F`, kind)).toBe('a'.repeat(limit));
  });

  it('is idempotent for seeded hostile strings, including long Unicode inputs', () => {
    let seed = 0x5eed1234;
    const random = (max: number): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed % max;
    };
    const fragments = [
      'Santa', 'x', ' ', '   \t\n\r', '\u00A0\u2028\u2029', '\uFEFF',
      '\u0000\u0007\u001F\u007F\u0085', '\u200B\u200C\u200D\u2060\u202E\u2066',
      '<>', '<<name>>', '🎅', '👩🏽‍🚀', '👨‍👩‍👧‍👦', '🇨🇦',
      'e\u0301', '\u0301\u034F', '1\uFE0F\u20E3', '\uD800', '\uDC00',
    ];
    for (let sample = 0; sample < 512; sample++) {
      const pieces = Array.from({ length: 10 + random(100) }, () => fragments[random(fragments.length)]!);
      const input = `${'x'.repeat(random(limit + 2))}${pieces.join('').repeat(sample % 32 === 0 ? 100 : 1)}`;
      const result = sanitiseName(input, kind);
      const context = `seed=0x5eed1234 sample=${sample} kind=${kind}`;
      expect(sanitiseName(result, kind), context).toBe(result);
      expect(result, context).toBe(result.trim());
      expect(Array.from(result).length, context).toBeLessThanOrEqual(limit);
      expect(result, context).not.toMatch(/[\p{Cc}\p{Cf}\p{Cs}\u034F<>]/u);
    }
  });
});
