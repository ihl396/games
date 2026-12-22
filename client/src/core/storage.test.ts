import { afterEach, describe, expect, it } from 'vitest';
import { createCredentialStore } from './storage';
import { TEST_TOKEN } from './testing/fakes';

afterEach(() => localStorage.clear());
describe.each(['memory', 'localStorage'] as const)('credential rejection (%s)', backend => {
  it.each(['replace-first', 'reject-first'] as const)('preserves replacement host tokens: %s', order => {
    const store = createCredentialStore({ storage: backend === 'memory' ? null : localStorage });
    const replacement = `${TEST_TOKEN}-replacement`;
    const unrelated = `${TEST_TOKEN}-unrelated`;
    store.setHostToken(TEST_TOKEN);
    store.setHostToken(TEST_TOKEN, 'ABC234');
    store.setHostToken(TEST_TOKEN, 'XYZ234');
    store.setHostToken(unrelated, 'DEF234');
    const replace = () => { store.setHostToken(replacement); store.setHostToken(replacement, 'ABC234'); };

    if (order === 'replace-first') replace();
    store.rejectHostToken(TEST_TOKEN, 'abc234');
    if (order === 'reject-first') {
      expect(store.getHostToken()).toBeNull();
      expect(store.getHostToken('ABC234')).toBeNull();
      replace();
    }

    expect(store.getHostToken()).toBe(replacement);
    expect(store.getHostToken('ABC234')).toBe(replacement);
    expect(store.getHostToken('XYZ234')).toBeNull();
    expect(store.getHostToken('DEF234')).toBe(unrelated);
    store.rejectHostToken(replacement, 'ABC234');
    expect(store.getHostToken()).toBeNull();
    expect(store.getHostToken('ABC234')).toBeNull();
  });

  it.each(['replace-first', 'reject-first'] as const)('preserves replacement player tokens and the device: %s', order => {
    const store = createCredentialStore({ storage: backend === 'memory' ? null : localStorage });
    const replacement = { playerId: 'player-1', playerToken: `${TEST_TOKEN}-replacement` };
    const unrelated = { playerId: 'player-2', playerToken: `${TEST_TOKEN}-unrelated` };
    store.setPlayer('ABC234', { playerId: 'player-1', playerToken: TEST_TOKEN });
    store.setPlayer('XYZ234', unrelated);
    const device = store.getDeviceId('ABC234');

    if (order === 'replace-first') store.setPlayer('ABC234', replacement);
    store.rejectPlayerToken(TEST_TOKEN, 'abc234');
    if (order === 'reject-first') {
      expect(store.getPlayer('ABC234')).toBeNull();
      store.setPlayer('ABC234', replacement);
    }

    expect(store.getPlayer('ABC234')).toEqual(replacement);
    expect(store.getPlayer('XYZ234')).toEqual(unrelated);
    expect(store.getDeviceId('ABC234')).toBe(device);
    store.rejectPlayerToken(replacement.playerToken, 'ABC234');
    expect(store.getPlayer('ABC234')).toBeNull();
    expect(store.getDeviceId('ABC234')).toBe(device);
  });
});
