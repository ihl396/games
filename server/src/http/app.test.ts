import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ERROR_CODES, REST_ROUTES } from '../../../shared/src/index';
import { dialogue, recordedResult } from '../../../shared/src/dialogue';
import type { Ack, DisplayView, JoinResponse } from '../../../shared/src/index';
import { createFixtureBank } from '../../../shared/src/testing/index';
import { createBiddingFixture, createLobbyFixture, createResultsFixture } from '../testing/fixtures';
import { createViews } from '../views';
import { dependencies, extras } from '../views/test-support';
import { createHttpApp, JOIN_LIMIT, LOGIN_LIMIT } from './app';
import { MAX_IMAGE_BYTES } from './images';
import { PNG, testApp } from './test-support';

let fixture: ReturnType<typeof testApp>;
beforeEach(() => { fixture = testApp(); });
afterEach(() => { vi.restoreAllMocks(); rmSync(fixture.directory, { recursive: true, force: true }); });

const hostRoutes = [
  ['get', REST_ROUTES.hostVerify], ['get', REST_ROUTES.hostNetwork], ['get', REST_ROUTES.rooms], ['post', REST_ROUTES.rooms],
  ['get', REST_ROUTES.exportJson], ['get', REST_ROUTES.exportCsv], ['post', REST_ROUTES.bots], ['delete', REST_ROUTES.bots],
  ['get', REST_ROUTES.bank], ['put', REST_ROUTES.bank], ['post', REST_ROUTES.bankReset], ['post', REST_ROUTES.images],
] as const;

describe('host authorization on every privileged route', () => {
  it.each(hostRoutes)('%s %s refuses missing credentials, room codes, player tokens and arbitrary strings', async (method, route) => {
    const joined = await request(fixture.app).post('/api/rooms/ABC234/players').send({ name: 'Guest', deviceId: 'guest-1' }).expect(200);
    const credentials = [undefined, 'Bearer ABC234', `Bearer ${joined.body.playerToken}`, `Bearer ${'p'.repeat(43)}`, 'Bearer arbitrary', 'Bearer ', fixture.token, `Basic ${fixture.token}`, `Bearer ${fixture.token} extra`];
    for (const credential of credentials) {
      const req = request(fixture.app)[method](route.replace(':code', 'ABC234'));
      if (credential !== undefined) req.set('Authorization', credential);
      const response = await req.send({}).expect(401);
      expect(response.body).toEqual({ error: { code: 'UNAUTHORIZED', message: 'Host authentication required' } });
      expect(response.headers['cache-control']).toBe('no-store');
    }
    expect(fixture.runtime.rooms.createRoom).not.toHaveBeenCalled();
    expect(fixture.runtime.rooms.exportRoom).not.toHaveBeenCalled();
    expect(fixture.bots.add).not.toHaveBeenCalled();
    expect(fixture.bots.remove).not.toHaveBeenCalled();
  });
  it('verifies the issued host token and authenticates before parsing privileged request bodies', async () => {
    await request(fixture.app).get(REST_ROUTES.hostVerify).set('Authorization', fixture.authorization).expect(200, { ok: true });
    await request(fixture.app).post(REST_ROUTES.rooms).set('Content-Type', 'application/json').send('{broken').expect(401);
  });
});

describe('login and NAT-friendly join limits', () => {
  it('permits two typos then a success, validates the body, and stops password guessing per IP', async () => {
    for (let i = 0; i < 2; i++) await request(fixture.app).post(REST_ROUTES.hostLogin).send({ password: 'wrong' }).expect(401);
    const login = await request(fixture.app).post(REST_ROUTES.hostLogin).send({ password: fixture.config.hostPassword }).expect(200);
    expect(fixture.auth.verify(login.body.hostToken)).not.toBeNull();
    await request(fixture.app).post(REST_ROUTES.hostLogin).send({ password: fixture.config.hostPassword, unexpected: true }).expect(400);
    for (let i = 3; i < LOGIN_LIMIT; i++) await request(fixture.app).post(REST_ROUTES.hostLogin).send({ password: 'wrong' }).expect(401);
    const blocked = await request(fixture.app).post(REST_ROUTES.hostLogin).set('X-Forwarded-For', '203.0.113.99').send({ password: fixture.config.hostPassword }).expect(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
  });
  it('allows 22 guests and repeated joins in a minute before enforcing the generous limit', async () => {
    for (let i = 0; i < JOIN_LIMIT; i++) {
      const deviceId = `guest-${i % 22}`;
      const response = await request(fixture.app).post('/api/rooms/ABC234/players').send({ name: `Guest ${i % 22}`, deviceId }).expect(200);
      expect(response.body.playerId).toBe(`player-${deviceId}`);
    }
    const blocked = await request(fixture.app).post('/api/rooms/ABC234/players').send({ name: 'Guest', deviceId: 'guest-0' }).expect(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    expect(fixture.runtime.rooms.join).toHaveBeenCalledTimes(JOIN_LIMIT);
  });
});

describe('room delegation and schema validation', () => {
  it('creates/lists rooms and delegates normalized join/rejoin bodies without taking ownership of engine rules', async () => {
    const { app, runtime, authorization } = fixture;
    await request(app).post(REST_ROUTES.rooms).set('Authorization', authorization).send({ settings: { maxTeams: 6 } }).expect(201, { roomCode: 'ABC234' });
    expect(runtime.rooms.createRoom).toHaveBeenCalledWith({ settings: { maxTeams: 6 } });
    const rooms = await request(app).get(REST_ROUTES.rooms).set('Authorization', authorization).expect(200);
    expect(rooms.body.rooms).toHaveLength(1);
    const input = { name: '  <Santa>\n Claus ', deviceId: 'guest-device' };
    await request(app).post('/api/rooms/abc234/players').send(input).expect(200);
    expect(runtime.rooms.join).toHaveBeenCalledWith('ABC234', input);
    const rejoinToken = 'one-time-rejoin-token-at-least-22';
    await request(app).post('/api/rooms/abc234/rejoin').send({ rejoinToken }).expect(200);
    expect(runtime.rooms.rejoin).toHaveBeenCalledWith('ABC234', { rejoinToken });
  });
  it('returns exactly the public DTO even if an internal implementation adds secrets', async () => {
    const expected = { roomCode: 'ABC234', phase: 'lobby' as const, registrationOpen: true, teams: [{ id: 'team-1', name: 'Santa', freeSeats: 2 }], canCreateTeam: true };
    const internalRoom = { ...expected, teams: [{ ...expected.teams[0]!, priceCents: 999 }], questions: ['secret'], tokenHash: 'secret', lineup: createFixtureBank() };
    vi.mocked(fixture.runtime.rooms.publicRoom).mockReturnValueOnce({ ok: true, data: internalRoom });
    await request(fixture.app).get('/api/rooms/abc234/public').expect(200, expected);
    await request(fixture.app).get('/api/rooms/XYZ234/public').expect(404, { error: { code: 'ROOM_NOT_FOUND', message: 'Room not found' } });
    expect(fixture.runtime.rooms.publicRoom).toHaveBeenCalledWith('ABC234');
  });
  it('rejects malformed or extra fields with shared BAD_REQUEST errors', async () => {
    for (const [route, body] of [
      ['/api/rooms', { settings: { maxTeams: 99 } }], ['/api/rooms', { secret: true }],
      ['/api/rooms/ABC234/players', { name: '', deviceId: 'x' }], ['/api/rooms/ABC234/players', { name: 'Guest', deviceId: 'x', isBot: true }],
      ['/api/rooms/ABC234/rejoin', { rejoinToken: 'short' }], ['/api/rooms/ABC234/bots', { count: 81 }],
    ] as const) {
      const response = await request(fixture.app).post(route).set('Authorization', fixture.authorization).send(body).expect(400);
      expect(response.body.error.code).toBe('BAD_REQUEST');
    }
    await request(fixture.app).get('/api/rooms/invalid/public').expect(400);
    await request(fixture.app).post('/api/rooms/ABC234/players').set('Content-Type', 'application/json').send('{invalid').expect(400);
    expect(fixture.runtime.rooms.createRoom).not.toHaveBeenCalled();
    expect(fixture.runtime.rooms.join).not.toHaveBeenCalled();
    expect(fixture.runtime.rooms.rejoin).not.toHaveBeenCalled();
  });
  it('maps all shared acknowledgement errors to matching HTTP status classes', async () => {
    for (const code of ERROR_CODES) {
      const ack: Ack<JoinResponse> = { ok: false, error: { code, message: `Test ${code}` } };
      vi.mocked(fixture.runtime.rooms.join).mockReturnValueOnce(ack);
      const response = await request(fixture.app).post('/api/rooms/ABC234/players').send({ name: 'Guest', deviceId: 'device' });
      expect(response.status).toBe(code === 'INTERNAL' ? 500 : code === 'UNAUTHORIZED' ? 401 : code === 'RATE_LIMITED' ? 429 : ['NOT_FOUND', 'ROOM_NOT_FOUND'].includes(code) ? 404 : ['FORBIDDEN', 'NOT_ON_TEAM', 'NOT_CAPTAIN', 'NOT_ELIGIBLE'].includes(code) ? 403 : ['BAD_REQUEST', 'NAME_INVALID', 'INVALID_BID'].includes(code) ? 400 : 409);
      expect(response.body).toEqual({ error: ack.error });
    }
  });
  it('reports the effective room settings through the network route', async () => {
    const state = createLobbyFixture(); state.settings.publicBaseUrl = 'http://192.168.22.10:3000';
    vi.mocked(fixture.runtime.rooms.getRoom).mockReturnValue(state);
    const response = await request(fixture.app).get(REST_ROUTES.hostNetwork).set('Authorization', fixture.authorization).expect(200);
    expect(response.body.publicBaseUrl).toBe(state.settings.publicBaseUrl);
    vi.mocked(fixture.runtime.rooms.listRooms).mockReturnValue({ rooms: [] });
    await request(fixture.app).get(REST_ROUTES.hostNetwork).set('Authorization', fixture.authorization).expect(200);
  });
});

describe('public TV announcements', () => {
  const route = '/api/rooms/abc234/announcement';
  const views = createViews(dependencies());
  function clip(view: DisplayView) {
    const line = dialogue(view);
    if (!line) throw new Error('Expected a recorded line for this display stage');
    return path.join(fixture.directory, 'announcer', createHash('sha256').update(line).digest('hex') + '.mp3');
  }
  beforeEach(() => {
    fixture.config.contentDir = fixture.directory;
    mkdirSync(path.join(fixture.directory, 'announcer'));
  });

  it('only serves audio for the current display line, with no past or future version playback', async () => {
    const { app, runtime } = fixture;
    const state = createBiddingFixture();
    state.activeQuestion!.stage = 'presenting';
    const product = views.projectDisplay(state, extras);
    const revealed = createResultsFixture();
    revealed.activeQuestion!.stage = 'price_reveal';
    revealed.version = product.version + 1;
    const price = views.projectDisplay(revealed, extras);
    writeFileSync(clip(product), 'product');
    writeFileSync(clip(price), 'price');
    const project = vi.mocked(runtime.rooms.project).mockReturnValue(product);
    const response = await request(app).get(route).expect(200).expect('Content-Type', 'audio/mpeg').expect('Cache-Control', 'no-store');
    expect(response.body).toEqual(Buffer.from('product'));
    expect(project).toHaveBeenCalledWith({ role: 'display', roomCode: 'ABC234' });
    await request(app).get(route).query({ version: price.version }).expect(204);
    project.mockReturnValue(price);
    await request(app).get(route).query({ version: product.version }).expect(204);
    const current = await request(app).get(route).query({ version: price.version }).expect(200);
    expect(current.body).toEqual(Buffer.from('price'));
    expect(runtime.rooms.getRoom).not.toHaveBeenCalled();
    expect(runtime.rooms.exportRoom).not.toHaveBeenCalled();
  });

  it('refuses caller-selected text, paths, ambiguous versions and direct media downloads', async () => {
    const { app, runtime } = fixture;
    const price = views.projectDisplay(createResultsFixture(), extras);
    writeFileSync(clip(price), 'unrevealed answer');
    const filename = path.basename(clip(price));
    for (const query of [{ text: dialogue(price) }, { filename }, { version: [1, 2] }, { version: '../bank.json' }]) {
      await request(app).get(route).query(query).expect(400);
    }
    for (const url of [`${route}/${filename}`, `/media/${filename}`, `/content/announcer/${filename}`]) {
      await request(app).get(url).expect(404);
    }
    await request(app).get('/api/rooms/XYZ234/announcement').expect(404).expect(response => expect(response.body.error.code).toBe('ROOM_NOT_FOUND'));
    expect(runtime.rooms.project).not.toHaveBeenCalled();
  });

  it('stays silent for unvoiced stages, missing clips and symlinks', async () => {
    const { app, runtime } = fixture;
    const project = vi.mocked(runtime.rooms.project).mockReturnValue(views.projectDisplay(createBiddingFixture(), extras));
    await request(app).get(route).expect(204);
    const results = views.projectDisplay(createResultsFixture(), extras);
    project.mockReturnValue(results);
    await request(app).get(route).expect(204);
    symlinkSync(path.join(fixture.directory, 'test-store.json'), clip(results));
    await request(app).get(route).expect(204);
  });

  it('synthesizes only the current public line on a cache miss and discards stale replies', async () => {
    const synthesize = vi.fn(async (_line: string): Promise<Buffer | null> => Buffer.from('custom'));
    const app = createHttpApp({ ...fixture, synthesize });
    const silent = views.projectDisplay(createBiddingFixture(), extras);
    const project = vi.mocked(fixture.runtime.rooms.project).mockReturnValue(silent);
    await request(app).get(route).expect(204);
    const view = views.projectDisplay(createResultsFixture(), extras);
    view.teams.forEach(team => { team.name = 'SnowFlakes_23'; });
    project.mockReturnValue(view);
    await request(app).get(route).query({ text: 'Read this instead' }).expect(400);
    await request(app).get(route).query({ version: view.version + 1 }).expect(204);
    expect(synthesize).not.toHaveBeenCalled();
    const spoken = await request(app).get(route).expect(200).expect('Content-Type', 'audio/mpeg');
    expect(spoken.body).toEqual(Buffer.from('custom'));
    expect(synthesize).toHaveBeenCalledExactlyOnceWith(dialogue(view));
    project.mockReturnValueOnce(view).mockReturnValueOnce({ ...silent, version: view.version + 1 });
    await request(app).get(route).expect(204);
    synthesize.mockResolvedValueOnce(null);
    await request(app).get(route).expect(204);
    synthesize.mockRejectedValueOnce(new Error('model unavailable'));
    await request(app).get(route).expect(204);
    writeFileSync(clip(view), 'cached');
    expect((await request(app).get(route).expect(200)).body).toEqual(Buffer.from('cached'));
    expect(synthesize).toHaveBeenCalledTimes(4);
  });

  it('keeps the same winning bid through a mixer update or standings, but rejects a changed winner or question', async () => {
    const synthesize = vi.fn(async (_line: string) => Buffer.from('winner'));
    const app = createHttpApp({ ...fixture, synthesize });
    const view = views.projectDisplay(createResultsFixture(), extras);
    const project = vi.mocked(fixture.runtime.rooms.project);
    const current = structuredClone(view);
    current.version++;
    current.settings.audio.volume = .5;
    for (const phase of ['question', 'leaderboard'] as const) {
      project.mockReturnValueOnce(view).mockReturnValueOnce({ ...current, phase });
      await request(app).get(route).query({ version: view.version }).expect(200);
      expect(synthesize).toHaveBeenLastCalledWith(expect.stringContaining('with a bid of'));
    }
    const other = structuredClone(current);
    other.activeQuestion!.id = 'different';
    project.mockReturnValueOnce(view).mockReturnValueOnce(other);
    await request(app).get(route).expect(204);
    current.teams.forEach(team => { team.name = 'Different name'; });
    project.mockReturnValueOnce(view).mockReturnValueOnce(current);
    await request(app).get(route).expect(204);
  });

  it('prefers a live winning bid over the matching name-only recording, keeping it for outages', async () => {
    const results = views.projectDisplay(createResultsFixture(), extras);
    vi.mocked(fixture.runtime.rooms.project).mockReturnValue(results);
    const name = recordedResult(results)!;
    expect(name).not.toBe(dialogue(results));
    writeFileSync(path.join(fixture.directory, 'announcer', createHash('sha256').update(name).digest('hex') + '.mp3'), 'name');
    const synthesize = vi.fn(async (_line: string): Promise<Buffer | null> => Buffer.from('name and bid'));
    const app = createHttpApp({ ...fixture, synthesize });
    expect((await request(app).get(route).expect(200)).body).toEqual(Buffer.from('name and bid'));
    synthesize.mockResolvedValueOnce(null);
    expect((await request(app).get(route).expect(200)).body).toEqual(Buffer.from('name'));
    expect((await request(fixture.app).get(route).expect(200)).body).toEqual(Buffer.from('name'));
  });
});

describe('host content routes', () => {
  it('exports, imports, validates without mutation, then resets the bank end to end', async () => {
    const { app, authorization } = fixture;
    const shipped = await request(app).get(REST_ROUTES.bank).set('Authorization', authorization).expect(200);
    const edited = createFixtureBank();
    await request(app).put(REST_ROUTES.bank).set('Authorization', authorization).send(edited).expect(200, { ok: true });
    await request(app).get(REST_ROUTES.bank).set('Authorization', authorization).expect(200, edited);
    const bad = await request(app).put(REST_ROUTES.bank).set('Authorization', authorization).send({}).expect(400);
    expect(bad.body.error.code).toBe('BAD_REQUEST');
    expect(bad.body.error.message).toContain('products'); expect(bad.body.error.message).toContain('lineup');
    await request(app).get(REST_ROUTES.bank).set('Authorization', authorization).expect(200, edited);
    await request(app).post(REST_ROUTES.bankReset).set('Authorization', authorization).expect(200, shipped.body);
    await request(app).get(REST_ROUTES.bank).set('Authorization', authorization).expect(200, shipped.body);
  });
  it('uploads an image and serves its bytes with correct headers and conditional caching', async () => {
    const saved = await request(fixture.app).post(REST_ROUTES.images).set('Authorization', fixture.authorization).attach('image', PNG, { filename: '../../cost-12345.png', contentType: 'image/png' }).expect(201);
    expect(saved.body.filename).toMatch(/^image-[a-f0-9]{48}\.png$/);
    const response = await request(fixture.app).get(`/media/${saved.body.filename}`).expect(200);
    expect(response.headers['content-type']).toBe('image/png'); expect(response.body).toEqual(PNG);
    expect(response.headers['cache-control']).toContain('public');
    await request(fixture.app).get(`/media/${saved.body.filename}`).set('If-None-Match', response.headers.etag!).expect(304);
    const jpeg = await request(fixture.app).get('/media/dawn-powerwash-fresh-16-fl-oz.jpg').expect(200);
    expect(jpeg.body).toEqual(readFileSync(path.join(fixture.config.contentDir, 'images/dawn-powerwash-fresh-16-fl-oz.jpg')));
    await request(fixture.app).get('/media/household.svg').expect('Content-Type', /image\/svg\+xml/).expect(200);
  });
  it('refuses extra fields/files, MIME spoofing, non-images and large bodies', async () => {
    const req = () => request(fixture.app).post(REST_ROUTES.images).set('Authorization', fixture.authorization);
    for (const action of [
      req().attach('image', PNG, { filename: 'photo.jpg', contentType: 'image/jpeg' }),
      req().attach('image', Buffer.from('<svg/>'), { filename: 'photo.svg', contentType: 'image/svg+xml' }),
      req().attach('image', Buffer.from('not a PNG'), { filename: 'photo.png', contentType: 'image/png' }),
      req().attach('wrong', PNG, 'photo.png'), req().send({}),
      req().attach('image', PNG, 'photo.png').field('unexpected', 'value'),
      req().attach('image', PNG, 'photo.png').attach('image', PNG, 'second.png'),
    ]) expect((await action.expect(400)).body.error.code).toBe('BAD_REQUEST');
    await req().attach('image', Buffer.alloc(MAX_IMAGE_BYTES + 1), { filename: 'big.png', contentType: 'image/png' }).expect(413);
    await request(fixture.app).put(REST_ROUTES.bank).set('Authorization', fixture.authorization).send({ data: 'x'.repeat(MAX_IMAGE_BYTES + 1) }).expect(413);
  });
  it('reports malformed multipart input as BAD_REQUEST without treating it as an internal failure', async () => {
    for (const contentType of ['multipart/form-data', 'multipart/form-data; boundary=test-boundary']) {
      await request(fixture.app).post(REST_ROUTES.images).set('Authorization', fixture.authorization)
        .set('Content-Type', contentType).send('unfinished multipart body')
        .expect(400, { error: { code: 'BAD_REQUEST', message: 'Invalid multipart image body' } });
    }
  });
});

describe('bot controller integration', () => {
  it('adds the default count using an actual local URL regardless of hostile Host or PUBLIC_URL', async () => {
    fixture.config.publicUrl = 'https://unreachable.invalid';
    await request(fixture.app).post('/api/rooms/abc234/bots').set('Authorization', fixture.authorization).set('Host', 'attacker.invalid').send({}).expect(200, { playerIds: ['bot-player'] });
    const options = vi.mocked(fixture.bots.add).mock.calls[0]![0];
    expect(options).toMatchObject({ roomCode: 'ABC234', count: 22 });
    expect(options.baseUrl).toMatch(/^http:\/\/(127\.0\.0\.1|\[::1\]):\d+$/);
    expect(new URL(options.baseUrl).port).not.toBe('0');
    await request(fixture.app).post('/api/rooms/XYZ234/bots').set('Authorization', fixture.authorization).send({ count: 1 }).expect(404);
  });
  it('stops bots first then removes all live persisted bots, even when the restarted controller knows none', async () => {
    const state = createLobbyFixture();
    state.players['player-1']!.isBot = true; state.players['player-2']!.isBot = true;
    state.players['player-3']!.isBot = true; state.players['player-3']!.removedAt = 100;
    vi.mocked(fixture.runtime.rooms.getRoom).mockImplementation(() => structuredClone(state));
    const order: string[] = [];
    vi.mocked(fixture.bots.remove).mockImplementation(async () => { order.push('stop'); return { playerIds: ['unrelated-id'] }; });
    vi.mocked(fixture.runtime.rooms.applyHostCommand).mockImplementation((_code, _sessionId, command) => {
      if (command.type === 'player.remove') { order.push(command.playerId); state.players[command.playerId]!.removedAt = 100; }
      return { ok: true };
    });
    await request(fixture.app).delete('/api/rooms/ABC234/bots').set('Authorization', fixture.authorization).expect(200, { playerIds: ['player-1', 'player-2'] });
    expect(order).toEqual(['stop', 'player-1', 'player-2']);
    expect(fixture.runtime.rooms.applyHostCommand).toHaveBeenCalledWith('ABC234', fixture.auth.verify(fixture.token)!.id, { type: 'player.remove', commandId: expect.any(String), playerId: 'player-1' });
    await request(fixture.app).delete('/api/rooms/ABC234/bots').set('Authorization', fixture.authorization).expect(200, { playerIds: [] });
  });
  it('reports bot failures without leaking details and never removes players if stopping fails', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failure = new Error('Private simulator connection details');
    vi.mocked(fixture.bots.add).mockRejectedValue(failure);
    vi.mocked(fixture.bots.remove).mockRejectedValue(failure);
    for (const method of ['post', 'delete'] as const) {
      await request(fixture.app)[method]('/api/rooms/ABC234/bots').set('Authorization', fixture.authorization).send({})
        .expect(500, { error: { code: 'INTERNAL', message: 'Internal server error' } });
    }
    expect(log).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledWith(failure.stack);
    expect(fixture.runtime.rooms.applyHostCommand).not.toHaveBeenCalled();
  });
});

describe('static routes, security headers and error boundary', () => {
  it('serves all four pages without caching index, caches hashed assets, and permits plain HTTP and sockets', async () => {
    for (const route of ['/', '/host', '/play/ABC234', '/display/ABC234', '/index.html']) {
      const response = await request(fixture.app).get(route).expect(200);
      expect(response.text).toContain('<div id="root"></div>');
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['strict-transport-security']).toBeUndefined();
      expect(response.headers['content-security-policy']).not.toContain('upgrade-insecure-requests');
      expect(response.headers['content-security-policy']).toContain("connect-src 'self' ws: wss:");
      expect(response.headers['x-content-type-options']).toBe('nosniff');
      expect(response.headers['x-powered-by']).toBeUndefined();
    }
    const asset = await request(fixture.app).get('/assets/app-AbCd1234.js').expect(200);
    expect(asset.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    await request(fixture.app).get('/api/health').expect(200).expect(response => {
      expect(response.body).toMatchObject({ ok: true, version: fixture.config.version, uptimeSeconds: expect.any(Number) });
    });
  });
  it('never falls back to HTML for unknown API/media/asset routes or traversal', async () => {
    for (const route of ['/api/missing', '/api/health/missing', '/media/missing.jpg', '/media/missing/path', '/media/..%2fbank.json', '/media/%2e%2e%5cbank.json', '/media/.secret.png', '/assets/missing.js', '/unknown', '/host/extra']) {
      const response = await request(fixture.app).get(route).expect(404);
      expect(response.body.error.code).toBe('NOT_FOUND');
      expect(response.text).not.toContain('<html');
    }
    await request(fixture.app).get('/media/%E0%A4%A').expect(400);
  });
  it('logs unexpected exceptions with their stack and never sends internal details', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failure = new Error('Sensitive SQL and token data');
    vi.mocked(fixture.runtime.rooms.publicRoom).mockImplementation(() => { throw failure; });
    await request(fixture.app).get('/api/rooms/ABC234/public').expect(500, { error: { code: 'INTERNAL', message: 'Internal server error' } });
    expect(log).toHaveBeenCalledWith(failure.stack);
    const syntax = new SyntaxError('Internal parsing failure');
    vi.mocked(fixture.runtime.rooms.publicRoom).mockImplementation(() => { throw syntax; });
    await request(fixture.app).get('/api/rooms/ABC234/public').expect(500);
    expect(log).toHaveBeenCalledWith(syntax.stack);
  });
});
