import { describe, expect, it } from 'vitest';
import { buildPlayerPageUrl, parseRejoinToken, REJOIN_TOKEN_QUERY_PARAM } from './index';

describe('canonical player page links', () => {
  it.each([
    ['https://party.example', '/play/ABC234'],
    ['https://party.example/', '/play/ABC234'],
    ['https://party.example/christmas', '/christmas/play/ABC234'],
    ['https://party.example/christmas/', '/christmas/play/ABC234'],
  ])('round-trips join and rejoin links from %s', (baseUrl, pathname) => {
    const joinUrl = buildPlayerPageUrl(baseUrl, 'abc234');
    expect(joinUrl).toBe(`https://party.example${pathname}`);
    expect(parseRejoinToken(new URL(joinUrl))).toBeNull();

    const token = 'one-time-token/+?=&% christmas';
    const rejoinUrl = new URL(buildPlayerPageUrl(baseUrl, 'abc234', token));
    expect(rejoinUrl.pathname).toBe(pathname);
    expect([...rejoinUrl.searchParams.keys()]).toEqual([REJOIN_TOKEN_QUERY_PARAM]);
    expect(REJOIN_TOKEN_QUERY_PARAM).toBe('rejoinToken');
    expect(parseRejoinToken(rejoinUrl)).toBe(token);
    expect(parseRejoinToken({ search: rejoinUrl.search })).toBe(token);
  });
  it('does not inherit a base URL query or fragment into the join link', () => {
    expect(buildPlayerPageUrl('https://party.example/christmas/?rejoinToken=old#old', 'ABC234'))
      .toBe('https://party.example/christmas/play/ABC234');
    expect(parseRejoinToken({ search: '?unrelated=value' })).toBeNull();
  });
});
