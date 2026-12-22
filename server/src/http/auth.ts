import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import type { HostAuth, HostAuthDependencies } from '../contracts/http';

const PASSWORD_KEY = 'hostPassword';
const digest = (value: string) => createHash('sha256').update(value, 'utf8').digest();

function addressPriority(interfaceName: string, address: string): number {
  const [first = 0, second = 0] = address.split('.').map(Number);
  const virtual = /^(utun|tun|tap|bridge|vmnet|veth|docker|br-|vEthernet|tailscale|zt)/i.test(interfaceName);
  const carrierGrade = first === 100 && second >= 64 && second <= 127;
  const linkLocal = first === 169 && second === 254;
  if (virtual || carrierGrade || linkLocal) return 3;

  const privateAddress = first === 10 || (first === 192 && second === 168) ||
    (first === 172 && second >= 16 && second <= 31);
  const physical = /^(en\d|en[opsx]|eth\d|wl[a-z]|wi-?fi|ethernet|wireless|local area connection)/i.test(interfaceName);
  if (privateAddress) return physical ? 0 : 1;
  return 2;
}

export function createHostAuth(
  { config, store }: HostAuthDependencies,
  getNetworkInterfaces: typeof networkInterfaces = networkInterfaces,
): HostAuth {
  let passwordDigest: Buffer | null = null;
  const initialize = () => {
    if (passwordDigest) return;
    let password = config.hostPassword ?? store.getConfig(PASSWORD_KEY);
    if (!password) {
      password = randomBytes(24).toString('base64url');
      store.setConfig(PASSWORD_KEY, password);
      console.log(`Host password: ${password}`);
    }
    passwordDigest = digest(password);
  };
  return {
    initialize,
    login(password) {
      initialize();
      // Fixed-size digests keep comparison constant-time even for different password lengths.
      if (!timingSafeEqual(digest(password), passwordDigest!)) {
        return { ok: false, error: { code: 'UNAUTHORIZED', message: 'Invalid host password' } };
      }
      const hostToken = randomBytes(32).toString('base64url');
      store.saveHostSession({ id: randomUUID(), tokenHash: digest(hostToken).toString('hex'), createdAt: Date.now(), expiresAt: null });
      return { ok: true, data: { hostToken } };
    },
    verify(hostToken) {
      if (!/^[A-Za-z0-9_-]{43}$/.test(hostToken)) return null;
      const hash = digest(hostToken).toString('hex');
      const session = store.findHostSession(hash);
      if (!session || !/^[a-f0-9]{64}$/.test(session.tokenHash) ||
          !timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(session.tokenHash, 'hex'))) return null;
      if (session.expiresAt !== null && session.expiresAt <= Date.now()) {
        store.deleteHostSession(session.id);
        return null;
      }
      return structuredClone(session);
    },
    network(settings) {
      const candidates = Object.entries(getNetworkInterfaces()).flatMap(([name, addresses]) =>
        (addresses ?? []).filter(address => address.family === 'IPv4' && !address.internal)
          .map(address => ({ address: address.address, priority: addressPriority(name, address.address) })));
      // Stable sorting preserves interface/address order within each priority tier.
      candidates.sort((left, right) => left.priority - right.priority);
      const lanBaseUrls = [...new Set(candidates.map(({ address }) => `http://${address}:${config.port}`))];
      let publicBaseUrl = settings?.publicBaseUrl ?? config.publicUrl ?? lanBaseUrls[0] ?? `http://127.0.0.1:${config.port}`;
      const hostname = new URL(publicBaseUrl).hostname.toLowerCase();
      if (lanBaseUrls[0] && (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname === '[::1]' || /^127\./.test(hostname))) {
        publicBaseUrl = lanBaseUrls[0];
      }
      return { lanBaseUrls, publicBaseUrl };
    },
  };
}
