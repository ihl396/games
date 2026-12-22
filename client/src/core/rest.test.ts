import { afterEach, describe, expect, it } from 'vitest';
import { createRestClient, RestError } from './rest';
import { createCredentialStore } from './storage';
import { fakeFetch, TEST_TOKEN } from './testing/fakes';
import { REST_ROUTES, type RestContract } from '../../../shared/src/rest';
import type { QuestionBank } from '../../../shared/src/index';

afterEach(() => localStorage.clear());
describe('typed REST transport', () => {
  it('covers every contract route, encodes paths, selects content type and attaches host authorization only when required', async () => {
    const fake = fakeFetch(); const store = createCredentialStore({ storage: null }); const api = createRestClient({ fetch: fake.fetcher, credentials: store });
    fake.respond({ ok: true }); await api.health();
    fake.respond({ hostToken: TEST_TOKEN }); await api.login('password'); expect(store.getHostToken()).toBe(TEST_TOKEN);
    fake.respond({ ok: true }); await api.verifyHost();
    fake.respond({ lanBaseUrls: [], publicBaseUrl: 'http://party.test' }); await api.network();
    fake.respond({ rooms: [] }); await api.listRooms();
    fake.respond({ roomCode: 'ABC234' }); await api.createRoom(); expect(store.getHostToken('ABC234')).toBe(TEST_TOKEN);
    fake.respond({ roomCode: 'ABC234' }); await api.publicRoom('abc234');
    fake.respond({ playerId: 'p', playerToken: TEST_TOKEN }); await api.join('ABC234', { name: 'Guest', deviceId: 'device' });
    fake.respond({ playerId: 'p', playerToken: `${TEST_TOKEN}-rotated` }); await api.rejoin('ABC234', { rejoinToken: 'one-time' });
    expect(store.getPlayer('ABC234')?.playerToken).toBe(`${TEST_TOKEN}-rotated`);
    fake.respond({ schemaVersion: 1 }); await api.exportJson('ABC234');
    fake.raw('Team,Points\nSleigh,20\n', 'text/csv'); expect(await api.exportCsv('ABC234')).toContain('Sleigh,20');
    fake.respond({ playerIds: [] }); await api.addBots('ABC234');
    fake.respond({ playerIds: [] }); await api.removeBots('ABC234');
    const bank: QuestionBank = { schemaVersion: 1, generatedOn: '2026-01-01', products: [], questions: [], lineup: { rounds: [{ id: 'round1', type: 'single', questionIds: [] }, { id: 'round2', type: 'cart', questionIds: [] }, { id: 'round3', type: 'higher_lower', questionIds: [] }, { id: 'round4', type: 'showcase', questionIds: [] }], backups: [], tiebreakers: [] } };
    fake.respond(bank); await api.getBank(); fake.respond({ ok: true }); await api.replaceBank(bank); fake.respond(bank); await api.resetBank();
    fake.respond({ filename: 'photo.png' }); await api.uploadImage({ field: 'image', filename: 'photo.png', mimeType: 'image/png', bytes: new Uint8Array([1, 2, 3]) });
    fake.raw('image-bytes', 'image/png'); const media = await api.media('photo name.png'); expect(media.contentType).toBe('image/png'); expect(new TextDecoder().decode(media.bytes)).toBe('image-bytes');
    fake.raw('ID3', 'audio/mpeg'); const audio = await api.request('GET /api/rooms/:code/announcement', { code: 'abc234' });
    expect(new TextDecoder().decode(audio!)).toBe('ID3');
    const expected = ['GET /api/health', 'POST /api/host/login', 'GET /api/host/verify', 'GET /api/host/network', 'GET /api/rooms', 'POST /api/rooms', 'GET /api/rooms/:code/public', 'POST /api/rooms/:code/players', 'POST /api/rooms/:code/rejoin', 'GET /api/rooms/:code/export.json', 'GET /api/rooms/:code/export.csv', 'POST /api/rooms/:code/bots', 'DELETE /api/rooms/:code/bots', 'GET /api/host/bank', 'PUT /api/host/bank', 'POST /api/host/bank/reset', 'POST /api/host/images', 'GET /media/:file', 'GET /api/rooms/:code/announcement'] as const satisfies readonly (keyof RestContract)[];
    expect(fake.requests.map(request => `${request.init.method} ${request.url.replace('ABC234', ':code').replace('photo%20name.png', ':file')}`)).toEqual(expected);
    expect(new Set(expected.map(route => route.split(' ')[1]))).toEqual(new Set(Object.values(REST_ROUTES)));
    for (const [index, request] of fake.requests.entries()) {
      const publicRoute = [0, 1, 6, 7, 8, 17, 18].includes(index);
      expect(new Headers(request.init.headers).get('Authorization')).toBe(publicRoute ? null : `Bearer ${TEST_TOKEN}`);
    }
    const upload = fake.requests[16]!; expect(new Headers(upload.init.headers).has('Content-Type')).toBe(false); expect(upload.init.body).toBeInstanceOf(FormData); expect((upload.init.body as FormData).get('image')).toBeInstanceOf(File);
    expect(api.mediaUrl('a b.png')).toBe('/media/a%20b.png');
  });
  it('only sends the room and version for narration and treats a silent or stale line as null', async () => {
    const { signal } = new AbortController();
    const api = createRestClient({ baseUrl: '/game/', hostToken: () => TEST_TOKEN, fetch: async (input, init) => {
      expect(input).toBe('/game/api/rooms/ABC234/announcement?version=0');
      expect(init?.signal).toBe(signal);
      expect(new Headers(init?.headers).has('Authorization')).toBe(false);
      expect(init?.body).toBeUndefined();
      return new Response(null, { status: 204 });
    } });
    await expect(api.announcement('abc234', 0, signal)).resolves.toBeNull();
  });
  it('allows obsolete announcements to be cancelled and propagates unknown room errors', async () => {
    const controller = new AbortController();
    controller.abort();
    const api = createRestClient({ fetch: async (_input, init) => {
      init?.signal?.throwIfAborted();
      return Response.json({ error: { code: 'ROOM_NOT_FOUND', message: 'Unknown room.' } }, { status: 404 });
    } });
    await expect(api.announcement('ABC234', 15, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    await expect(api.announcement('ABC234', 15)).rejects.toMatchObject({ code: 'ROOM_NOT_FOUND', status: 404 });
  });
  it('maps shared errors, refuses unauthenticated host requests and clears a rejected host token', async () => {
    const fake = fakeFetch(); const store = createCredentialStore({ storage: null }); const api = createRestClient({ fetch: fake.fetcher, credentials: store });
    await expect(api.listRooms()).rejects.toMatchObject({ code: 'UNAUTHORIZED', status: 401 }); expect(fake.requests).toHaveLength(0);
    fake.respond({ error: { code: 'NAME_TAKEN', message: 'Pick another name.' } }, 409);
    await expect(api.join('ABC234', { name: 'Duplicate', deviceId: 'd' })).rejects.toMatchObject({ code: 'NAME_TAKEN', status: 409, error: { code: 'NAME_TAKEN', message: 'Pick another name.' } });
    store.setHostToken(TEST_TOKEN); store.setHostToken(TEST_TOKEN, 'ABC234'); store.setHostToken(TEST_TOKEN, 'XYZ234'); fake.respond({ error: { code: 'UNAUTHORIZED', message: 'Expired.' } }, 401);
    await expect(api.verifyHost()).rejects.toBeInstanceOf(RestError); expect(store.getHostToken()).toBeNull(); expect(store.getHostToken('XYZ234')).toBeNull();
    await expect(api.health()).rejects.toMatchObject({ code: 'INTERNAL', status: 0 });
    fake.raw('not json'); await expect(api.health()).rejects.toMatchObject({ code: 'INTERNAL', message: 'The server returned an unreadable response.' });
  });
  it.each(['/api/host/verify', '/api/rooms/ABC234/export.csv'])('preserves a new login when an old request to %s is rejected late', async path => {
    const store = createCredentialStore({ storage: null });
    const fake = fakeFetch();
    const replacement = `${TEST_TOKEN}-replacement`;
    let refuse!: (response: Response) => void;
    const delayed = new Promise<Response>(resolve => { refuse = resolve; });
    const fetcher: typeof fetch = (input, init) => {
      if (String(input) !== path) return fake.fetcher(input, init);
      expect(new Headers(init?.headers).get('Authorization')).toBe(`Bearer ${TEST_TOKEN}`);
      return delayed;
    };
    const api = createRestClient({ fetch: fetcher, credentials: store });
    store.setHostToken(TEST_TOKEN); store.setHostToken(TEST_TOKEN, 'ABC234'); store.setHostToken(TEST_TOKEN, 'XYZ234');
    const pending = path === '/api/host/verify' ? api.verifyHost() : api.exportCsv('ABC234');
    const rejected = expect(pending).rejects.toMatchObject({ code: 'UNAUTHORIZED', status: 401 });
    fake.respond({ hostToken: replacement });
    await api.login('new-password');
    store.setHostToken(replacement, 'ABC234');

    refuse(new Response(JSON.stringify({ error: { code: 'UNAUTHORIZED', message: 'Old token expired.' } }), { status: 401 }));
    await rejected;

    expect(store.getHostToken()).toBe(replacement);
    expect(store.getHostToken('ABC234')).toBe(replacement);
    expect(store.getHostToken('XYZ234')).toBeNull();
  });
});
