import { expect, type Page } from '@playwright/test';

export async function assertGuestCannotHost(page: Page, roomCode: string) {
  const results = await page.evaluate(async code => {
    const raw = localStorage.getItem(`christmas-party:${code}:player`);
    if (!raw) throw new Error(`No stored player credentials for ${code}`);
    const { playerToken } = JSON.parse(raw) as { playerToken: string };
    const paths = ['/api/host/verify', '/api/host/network', '/api/host/bank', '/api/rooms', `/api/rooms/${code}/export.json`, `/api/rooms/${code}/export.csv`];
    const http = await Promise.all(paths.map(async path => {
      const response = await fetch(path, { headers: { Authorization: `Bearer ${playerToken}` } });
      return { path, status: response.status, body: await response.json() as unknown };
    }));
    const create = await fetch('/api/rooms', { method: 'POST', headers: { Authorization: `Bearer ${playerToken}`, 'Content-Type': 'application/json' }, body: '{}' });
    http.push({ path: 'POST /api/rooms', status: create.status, body: await create.json() as unknown });
    const probe = (role: 'host' | 'player') => new Promise<unknown>((resolve, reject) => {
      const url = new URL('/socket.io/?EIO=4&transport=websocket', location.href); url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
      const socket = new WebSocket(url);
      const timer = setTimeout(() => { socket.close(); reject(new Error(`${role} authorization probe timed out`)); }, 10_000);
      const done = (result: unknown) => { clearTimeout(timer); socket.close(); resolve(result); };
      socket.onerror = () => { clearTimeout(timer); reject(new Error(`${role} authorization WebSocket failed`)); };
      socket.onmessage = event => {
        const packet = String(event.data);
        if (packet === '2') { socket.send('3'); return; }
        if (packet.startsWith('0')) socket.send(`40${JSON.stringify(role === 'host' ? { role, roomCode: code, hostToken: playerToken } : { role, roomCode: code, playerToken })}`);
        else if (packet.startsWith('44')) done({ handshakeRefused: JSON.parse(packet.slice(2)) as unknown });
        else if (packet.startsWith('40')) {
          if (role === 'host') done({ unexpectedlyAuthenticated: true });
          else {
            // LAN HTTP is not a secure context: randomUUID is unavailable there,
            // while getRandomValues is also what the production client uses.
            const commandId = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
            socket.send(`420${JSON.stringify(['host:command', { type: 'game.start', commandId }])}`);
          }
        } else if (packet.startsWith('430')) done({ commandAck: (JSON.parse(packet.slice(3)) as unknown[])[0] });
      };
    });
    return { http, hostSocket: await probe('host'), playerSocket: await probe('player') };
  }, roomCode);
  for (const response of results.http) {
    expect(response.status, `Guest URL ${page.url()} / ${response.path}: expected 401/403; actual ${JSON.stringify(response)}`).toBeGreaterThanOrEqual(401);
    expect(response.status, `Guest ${response.path}: denial must be authentication, not an unrelated server error`).toBeLessThanOrEqual(403);
    expect(response.body, `Guest ${response.path}: expected structured UNAUTHORIZED/FORBIDDEN error; actual body`).toMatchObject({ error: { code: expect.stringMatching(/^(UNAUTHORIZED|FORBIDDEN)$/) } });
  }
  expect(results.hostSocket, `Guest ${page.url()}: expected player token refused at host WebSocket handshake; actual`).toMatchObject({ handshakeRefused: { data: { code: expect.stringMatching(/^(UNAUTHORIZED|FORBIDDEN)$/) } } });
  expect(results.playerSocket, `Guest ${page.url()}: expected host:command refused on authenticated player socket; actual`).toMatchObject({ commandAck: { ok: false, error: { code: 'FORBIDDEN' } } });
}
