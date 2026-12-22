import { describe, expect, it } from 'vitest';
import {
  BOT_DEVICE_ID_PREFIX, defaultGameSettings, formatCents, gameSettingsSchema, generateRoomCode, handshakeAuthSchema, hostCommandSchema,
  isRoomCode, joinRequestSchema, nameKey, normaliseRoomCode, parseDollarAmount, playerCommandSchema, ROOM_CODE_ALPHABET, sanitiseName, validateBank,
} from './index';
import { createFixtureBank } from './testing/index';

describe('integer money at the input/output edge', () => {
  it.each([[1, '$0.01'], [100, '$1.00'], [123456, '$1,234.56'], [0, '$0.00'], [-105, '-$1.05'], [100000000, '$1,000,000.00']])('formats %i', (cents, expected) => expect(formatCents(cents as number)).toBe(expected));
  it.each(['0.01', '$0.01', '000.01'])('strictly parses %s to one cent', value => expect(parseDollarAmount(value)).toBe(1));
  it.each([['24.99', 2499], ['1.2', 120], ['1', 100], ['$1000000.00', 100000000]])('parses %s without rounding', (value, expected) => expect(parseDollarAmount(value as string)).toBe(expected));
  it.each(['', '0', '0.00', '-1', '+1', '1e3', 'NaN', 'Infinity', ' 1', '1 ', '.01', '1.', '1.001', '$$1', '1,000.00', '1_000', '1000000.01', '999999999999999999999999999999', '１.００'])('rejects %j', value => expect(parseDollarAmount(value)).toBeNull());
  it('rejects fractional and unsafe formatter input', () => {
    expect(() => formatCents(1.5)).toThrow('integer cents');
    expect(() => formatCents(Number.MAX_SAFE_INTEGER + 1)).toThrow('integer cents');
  });
});
describe('identity helpers', () => {
  it('normalizes codes but never substitutes ambiguous characters', () => {
    expect(normaliseRoomCode(' abc234 ')).toBe('ABC234');
    expect(isRoomCode('ABC234')).toBe(true);
    for (const char of '01OIL') expect(ROOM_CODE_ALPHABET).not.toContain(char);
    expect(isRoomCode('ABCO12')).toBe(false);
  });
  it('uses injected entropy and retries collisions case-insensitively', () => {
    let draws = 0;
    expect(generateRoomCode(() => draws++ < 6 ? 0 : 1, ['aaaaaa'])).toBe('BBBBBB');
    expect(() => generateRoomCode(() => -1)).toThrow('invalid index');
    expect(() => generateRoomCode(() => 0, ['AAAAAA'])).toThrow('unique room code');
  });
  it('sanitizes controls, brackets, whitespace and Unicode length', () => {
    expect(sanitiseName('  <Santa>\n\tClaus\u0000\u200B  ', 'player')).toBe('Santa Claus');
    expect(sanitiseName('<>\u0000', 'team')).toBe('');
    expect(Array.from(sanitiseName('🎅'.repeat(30), 'player'))).toHaveLength(20);
    expect(sanitiseName('x'.repeat(30), 'team')).toHaveLength(24);
    expect(nameKey('SANTA')).toBe(nameKey('Santa'));
  });
});
describe('schemas and full content structural validation', () => {
  it('lets bots use the public join contract without accepting an isBot override', () => {
    const botJoin = { name: 'Test Bot', deviceId: `${BOT_DEVICE_ID_PREFIX}fixture-device-1` };
    expect(joinRequestSchema.parse(botJoin)).toEqual(botJoin);
    expect(joinRequestSchema.safeParse({ ...botJoin, isBot: false }).success).toBe(false);
    expect(joinRequestSchema.safeParse({ name: 'Test Guest', deviceId: 'guest-device-1', isBot: true }).success).toBe(false);
  });
  it('accepts defaults and rejects unknown keys and out-of-range settings', () => {
    expect(gameSettingsSchema.safeParse(defaultGameSettings()).success).toBe(true);
    expect(gameSettingsSchema.safeParse({ ...defaultGameSettings(), maxTeams: 11 }).success).toBe(false);
    expect(gameSettingsSchema.safeParse({ ...defaultGameSettings(), unexpected: true }).success).toBe(false);
  });
  it.each(['musicVolume', 'announcerVolume', 'effectsVolume'])('limits %s to a fraction of master volume', key => {
    const settings = defaultGameSettings();
    const parse = (value: unknown) => gameSettingsSchema.safeParse({ ...settings, audio: { ...settings.audio, [key]: value } });
    for (const value of [0, .25, 1]) expect(parse(value).success).toBe(true);
    for (const value of [-.01, 1.01, NaN, '0.5']) expect(parse(value).success).toBe(false);
  });
  it('accepts every fictional question type and a complete lineup', () => {
    const bank = createFixtureBank();
    expect(validateBank(bank).ok).toBe(true);
    expect(new Set(bank.questions.map(question => question.type))).toEqual(new Set(['single', 'cart', 'higher_lower', 'showcase', 'tiebreaker']));
  });
  it.each(['proposed', 'duplicate', 'count', 'reference', 'lineup', 'schema'] as const)('rejects a bank with %s corruption', corruption => {
    const bank = createFixtureBank();
    if (corruption === 'proposed') {
      const q = bank.questions.find(question => question.type === 'higher_lower')!;
      if (q.type === 'higher_lower') q.proposedPriceCents = bank.products.find(product => product.id === q.productId)!.priceCents;
    }
    if (corruption === 'duplicate') {
      const first = bank.questions[0]!; const second = bank.questions[1]!;
      if ('productId' in first && 'productId' in second) second.productId = first.productId;
    }
    if (corruption === 'count') bank.lineup.rounds[0].questionIds.pop();
    if (corruption === 'reference') bank.products.shift();
    if (corruption === 'lineup') bank.lineup.backups.push(bank.lineup.rounds[0].questionIds[0]!);
    if (corruption === 'schema') bank.products[0]!.priceCents = 1.5;
    const result = validateBank(bank);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues[0]?.message.length).toBeGreaterThan(0);
  });
  it('requires stable command ids and rejects extra, malformed or unknown payloads', () => {
    expect(hostCommandSchema.safeParse({ type: 'game.start', commandId: 'request-1' }).success).toBe(true);
    expect(hostCommandSchema.safeParse({ type: 'game.start' }).success).toBe(false);
    expect(hostCommandSchema.safeParse({ type: 'game.start', commandId: 'r', secret: true }).success).toBe(false);
    expect(hostCommandSchema.safeParse({ type: 'game.autostart', commandId: 'r' }).success).toBe(false);
    expect(playerCommandSchema.safeParse({ type: 'bid.submit', commandId: 'r', value: { kind: 'price', amountCents: 0 } }).success).toBe(false);
    expect(playerCommandSchema.safeParse({ type: 'bid.submit', commandId: 'r', value: { kind: 'choice', choice: 'higher' } }).success).toBe(true);
    expect(handshakeAuthSchema.safeParse({ role: 'display', roomCode: 'abc234' }).success).toBe(true);
    expect(handshakeAuthSchema.safeParse({ role: 'host', roomCode: 'ABC234' }).success).toBe(false);
  });
});
