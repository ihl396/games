import { createHash } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import type { NetworkInterfaceInfo } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultGameSettings } from '../../../shared/src/index';
import { createHostAuth } from './auth';
import { testConfig, testStore } from './test-support';

const directories: string[] = [];
afterEach(() => { vi.restoreAllMocks(); for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true }); });
function setup() {
  const fixture = testConfig(); directories.push(fixture.directory);
  return { ...fixture, store: testStore(fixture.directory) };
}

describe('host credentials', () => {
  it('generates, persists and prints exactly once, then uses the same password after restart', () => {
    const { config, store, directory } = setup(); config.hostPassword = null;
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const auth = createHostAuth({ config, store });
    auth.initialize(); auth.initialize();
    expect(log).toHaveBeenCalledTimes(1);
    const password = String(log.mock.calls[0]![0]).replace('Host password: ', '');
    expect(Buffer.from(password, 'base64url').length).toBeGreaterThanOrEqual(16);
    const restarted = createHostAuth({ config, store: testStore(directory) });
    restarted.initialize();
    expect(restarted.login(password).ok).toBe(true);
    expect(log).toHaveBeenCalledTimes(1);
    expect(store.setConfig).toHaveBeenCalledTimes(1);
  });
  it('uses the configured password without storing or printing it, and hashes independent random sessions across restart', () => {
    const { config, store, directory } = setup();
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    store.setConfig('hostPassword', 'stale-generated-password');
    const auth = createHostAuth({ config, store });
    expect(auth.login('stale-generated-password')).toMatchObject({ ok: false, error: { code: 'UNAUTHORIZED' } });
    for (const wrong of ['', 'x', 'test-host-passworD', 'x'.repeat(1024)]) expect(auth.login(wrong).ok).toBe(false);
    const tokens = Array.from({ length: 10 }, () => {
      const ack = auth.login(config.hostPassword!);
      if (!ack.ok || !ack.data) throw new Error('Login failed');
      return ack.data.hostToken;
    });
    expect(new Set(tokens).size).toBe(10);
    const persisted = readFileSync(path.join(directory, 'test-store.json'), 'utf8');
    expect(persisted).not.toContain(config.hostPassword!);
    for (const token of tokens) {
      expect(Buffer.from(token, 'base64url').length).toBe(32);
      expect(persisted).not.toContain(token);
      expect(createHostAuth({ config, store: testStore(directory) }).verify(token)?.tokenHash)
        .toBe(createHash('sha256').update(token).digest('hex'));
    }
    expect(log).not.toHaveBeenCalled();
  });
  it('accepts only live host sessions and removes expired ones', () => {
    const { config, store } = setup();
    const auth = createHostAuth({ config, store });
    const login = auth.login(config.hostPassword!);
    if (!login.ok || !login.data) throw new Error('Login failed');
    const token = login.data.hostToken;
    const session = auth.verify(token)!;
    for (const wrong of ['ABC234', 'player-token', 'a'.repeat(43), '', ` ${token}`, token + 'x']) expect(auth.verify(wrong)).toBeNull();
    store.saveHostSession({ ...session, expiresAt: Date.now() - 1 });
    expect(auth.verify(token)).toBeNull();
    expect(store.deleteHostSession).toHaveBeenCalledWith(session.id);
    store.saveHostSession({ ...session, expiresAt: Date.now() + 60_000 });
    expect(auth.verify(token)).not.toBeNull();
    store.deleteHostSession(session.id);
    expect(auth.verify(token)).toBeNull();
  });
});

describe('LAN discovery', () => {
  const ipv4 = (address: string, internal = false): NetworkInterfaceInfo => ({ address, internal, family: 'IPv4', netmask: '255.255.255.0', mac: '00:00:00:00:00:00', cidr: `${address}/24` });
  const ipv6 = (address: string): NetworkInterfaceInfo => ({ address, internal: false, family: 'IPv6', netmask: 'ffff:ffff:ffff:ffff::', mac: '00:00:00:00:00:00', cidr: `${address}/64`, scopeid: 0 });
  const baseUrls = (addresses: string[]) => addresses.map(address => `http://${address}:3000`);

  it('lists every distinct external IPv4 and honors host setting, environment, then detection precedence', () => {
    const { config, store } = setup();
    const auth = createHostAuth({ config, store }, () => ({ lo: [ipv4('127.0.0.1', true)], en0: [ipv4('192.168.1.5'), ipv6('2001:db8::1')], en1: [ipv4('10.2.3.4'), ipv4('192.168.1.5')], empty: undefined, ipv6: [ipv6('fe80::1')] }));
    expect(auth.network()).toEqual({ lanBaseUrls: ['http://192.168.1.5:3000', 'http://10.2.3.4:3000'], publicBaseUrl: 'http://192.168.1.5:3000' });
    config.publicUrl = 'https://party.example';
    expect(auth.network().publicBaseUrl).toBe(config.publicUrl);
    const settings = defaultGameSettings(); settings.publicBaseUrl = 'http://192.168.1.8:3000';
    expect(auth.network(settings).publicBaseUrl).toBe(settings.publicBaseUrl);
    for (const loopback of ['http://localhost:3000', 'http://party.localhost:3000', 'http://127.0.0.1:3000', 'http://127.2.3.4:3000', 'http://[::1]:3000']) {
      settings.publicBaseUrl = loopback;
      expect(auth.network(settings).publicBaseUrl).toBe('http://192.168.1.5:3000');
      config.publicUrl = loopback;
      expect(auth.network().publicBaseUrl).toBe('http://192.168.1.5:3000');
    }
  });

  it('prefers Mac Wi-Fi over Docker, a VM bridge, a VPN and Tailscale without losing alternatives', () => {
    const interfaces = {
      utun3: [ipv4('10.8.0.2')],
      docker0: [ipv4('172.17.0.1')],
      bridge100: [ipv4('192.168.64.1'), ipv4('192.168.1.5')],
      tailscale0: [ipv4('100.100.1.2')],
      en0: [ipv6('fe80::1'), ipv4('192.168.1.5')],
    };
    const original = structuredClone(interfaces);
    const { config, store } = setup();
    const auth = createHostAuth({ config, store }, () => interfaces);
    const expected = {
      lanBaseUrls: baseUrls(['192.168.1.5', '10.8.0.2', '172.17.0.1', '192.168.64.1', '100.100.1.2']),
      publicBaseUrl: 'http://192.168.1.5:3000',
    };
    expect(auth.network()).toEqual(expected);
    expect(auth.network()).toEqual(expected);
    expect(interfaces).toEqual(original);
    config.publicUrl = 'http://100.100.1.2:3000';
    expect(auth.network().publicBaseUrl).toBe(config.publicUrl);
    const settings = defaultGameSettings(); settings.publicBaseUrl = 'http://10.8.0.2:3000';
    expect(auth.network(settings)).toEqual({ ...expected, publicBaseUrl: settings.publicBaseUrl });
  });

  it.each([
    ['en1', 'en0'], ['en0', 'en1'], ['eth0', 'wlan0'], ['enp3s0', 'wlp2s0'],
    ['eno1', 'wlo1'], ['ens33', 'wlx001122334455'], ['enx001122334455', 'WiFi'],
    ['Ethernet 2', 'Wi-Fi'], ['Wi-Fi', 'Ethernet'], ['Local Area Connection', 'Wireless Network Connection'],
  ])('preserves table order for physical interfaces %s and %s ahead of other private addresses', (first, second) => {
    const { config, store } = setup();
    const auth = createHostAuth({ config, store }, () => ({
      other: [ipv4('192.168.50.1')],
      [first]: [ipv4('10.0.0.2'), ipv4('172.16.1.2')],
      [second]: [ipv4('192.168.1.5')],
    }));
    expect(auth.network()).toEqual({
      lanBaseUrls: baseUrls(['10.0.0.2', '172.16.1.2', '192.168.1.5', '192.168.50.1']),
      publicBaseUrl: 'http://10.0.0.2:3000',
    });
  });

  it.each(['utun0', 'tun0', 'tap0', 'bridge100', 'vmnet8', 'veth123abc', 'docker0', 'br-123abc', 'vEthernet (Default Switch)', 'tailscale0', 'ztabcdef', 'TUN1'])('ranks private addresses on %s after ordinary IPv4 addresses', name => {
    const { config, store } = setup();
    const auth = createHostAuth({ config, store }, () => ({
      [name]: [ipv4('192.168.99.1')],
      public: [ipv4('203.0.113.5')],
      other: [ipv4('10.2.3.4')],
      en0: [ipv4('192.168.1.5')],
    }));
    expect(auth.network()).toEqual({
      lanBaseUrls: baseUrls(['192.168.1.5', '10.2.3.4', '203.0.113.5', '192.168.99.1']),
      publicBaseUrl: 'http://192.168.1.5:3000',
    });
  });

  it('uses exact private, carrier-grade and link-local ranges even on physical interfaces', () => {
    const privateAddresses = ['10.0.0.0', '10.255.255.255', '172.16.0.0', '172.31.255.255', '192.168.0.0', '192.168.255.255'];
    const ordinaryAddresses = ['9.255.255.255', '11.0.0.0', '172.15.255.255', '172.32.0.0', '192.167.255.255', '192.169.0.0', '100.63.255.255', '100.128.0.0', '169.253.255.255', '169.255.0.0'];
    const lastAddresses = ['100.64.0.0', '100.127.255.255', '169.254.0.0', '169.254.255.255'];
    const { config, store } = setup();
    const auth = createHostAuth({ config, store }, () => ({
      en0: [...lastAddresses, ...ordinaryAddresses, ...privateAddresses].map(address => ipv4(address)),
    }));
    expect(auth.network()).toEqual({
      lanBaseUrls: baseUrls([...privateAddresses, ...ordinaryAddresses, ...lastAddresses]),
      publicBaseUrl: 'http://10.0.0.0:3000',
    });
  });

  it.each([
    ['a private VPN', 'utun0', '10.8.0.2'],
    ['a public VPN', 'tun0', '203.0.113.5'],
    ['Tailscale', 'tailscale0', '100.100.1.2'],
    ['carrier-grade space', 'en0', '100.64.1.2'],
    ['link-local', 'en0', '169.254.1.2'],
  ])('uses the candidate instead of loopback when only %s is available', (_label, name, address) => {
    const { config, store } = setup();
    const auth = createHostAuth({ config, store }, () => ({ [name]: [ipv4(address)] }));
    const expected = { lanBaseUrls: baseUrls([address]), publicBaseUrl: `http://${address}:3000` };
    expect(auth.network()).toEqual(expected);
    config.publicUrl = 'http://localhost:3000';
    expect(auth.network()).toEqual(expected);
    const settings = defaultGameSettings(); settings.publicBaseUrl = 'http://localhost:3000';
    expect(auth.network(settings)).toEqual(expected);
  });

  it.each([
    ['nothing', {}],
    ['an undefined interface', { empty: undefined }],
    ['an empty interface', { en0: [] }],
    ['internal IPv4', { lo: [ipv4('127.0.0.1', true)] }],
    ['IPv6 only', { en0: [ipv6('2001:db8::1'), ipv6('fe80::1')] }],
  ])('uses loopback when the interface table contains %s', (_label, interfaces) => {
    const { config, store } = setup();
    expect(createHostAuth({ config, store }, () => interfaces).network()).toEqual({ lanBaseUrls: [], publicBaseUrl: 'http://127.0.0.1:3000' });
  });

  it('reads the injected interface table again when the network changes', () => {
    const { config, store } = setup();
    const getNetworkInterfaces = vi.fn()
      .mockReturnValueOnce({ en0: [ipv4('192.168.1.5')] })
      .mockReturnValueOnce({ utun0: [ipv4('10.8.0.2')] });
    const auth = createHostAuth({ config, store }, getNetworkInterfaces);
    expect(auth.network().publicBaseUrl).toBe('http://192.168.1.5:3000');
    expect(auth.network()).toEqual({ lanBaseUrls: ['http://10.8.0.2:3000'], publicBaseUrl: 'http://10.8.0.2:3000' });
  });
});
