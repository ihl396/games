import { errorCodeSchema, type AppError } from '../../../shared/src/commands';
import { REST_ROUTES, roomRoute, type RestContract, type CreateRoomRequest, type JoinRequest, type RejoinRequest, type ReplaceBankRequest, type UploadImageRequest } from '../../../shared/src/rest';
import { normaliseRoomCode } from '../../../shared/src/identity';
import { credentials, type CredentialStore } from './storage';

export class RestError extends Error implements AppError {
  readonly code: AppError['code'];
  constructor(readonly error: AppError, readonly status = 0) { super(error.message); this.name = 'RestError'; this.code = error.code; }
}
export function readAppError(value: unknown): AppError | null {
  if (!value || typeof value !== 'object') return null;
  if ('error' in value) return readAppError(value.error);
  if ('code' in value && 'message' in value && typeof value.message === 'string') {
    const code = errorCodeSchema.safeParse(value.code);
    if (code.success) return { code: code.data, message: value.message };
  }
  return null;
}
type Route = keyof RestContract;
type PathArgs<K extends Route> = K extends `${string}:code${string}` ? { code: string } : K extends `${string}:file${string}` ? { file: string } : Record<never, never>;
type RequestArgs<K extends Route> = PathArgs<K>
  & (RestContract[K] extends { request: infer R } ? { body: R } : { body?: never })
  & (RestContract[K] extends { query: infer Q } ? { query?: Q } : { query?: never })
  & { signal?: AbortSignal | undefined };
type Args<K extends Route> = K extends `${string}:${string}` ? [args: RequestArgs<K>] : RestContract[K] extends { request: unknown } ? [args: RequestArgs<K>] : [args?: RequestArgs<K>];
export interface RestClientOptions { fetch?: typeof fetch; baseUrl?: string; credentials?: CredentialStore; hostToken?: () => string | null }
export function createRestClient(options: RestClientOptions = {}) {
  const store = options.credentials ?? credentials;
  const fetcher = options.fetch ?? globalThis.fetch.bind(globalThis);
  const base = (options.baseUrl ?? '').replace(/\/$/, '');
  const token = options.hostToken ?? (() => store.getHostToken());
  async function request<K extends Route>(route: K, ...args: Args<K>): Promise<RestContract[K]['response']> {
    const [method, template = ''] = route.split(' ');
    const input = args[0] as { code?: string; file?: string; body?: unknown; query?: Record<string, string | number>; signal?: AbortSignal } | undefined;
    let path = template;
    if (input?.code !== undefined) path = roomRoute(path, normaliseRoomCode(input.code));
    if (input?.file !== undefined) path = path.replace(':file', encodeURIComponent(input.file));
    const privileged = (path.startsWith('/api/host/') && path !== REST_ROUTES.hostLogin) || path === REST_ROUTES.rooms || /\/(export\.(json|csv)|bots)$/.test(path);
    if (input?.query) {
      const query = new URLSearchParams();
      for (const [key, value] of Object.entries(input.query)) query.set(key, String(value));
      if (query.size) path += `?${query}`;
    }
    const headers = new Headers();
    const hostToken = privileged ? token() : null;
    if (privileged && !hostToken) throw new RestError({ code: 'UNAUTHORIZED', message: 'Please sign in as host.' }, 401);
    if (hostToken) headers.set('Authorization', `Bearer ${hostToken}`);
    let body: BodyInit | undefined;
    if (input?.body !== undefined) {
      if (route === 'POST /api/host/images') {
        const upload = input.body as UploadImageRequest;
        const form = new FormData();
        form.append(upload.field, new Blob([new Uint8Array(upload.bytes)], { type: upload.mimeType }), upload.filename); body = form;
      } else { headers.set('Content-Type', 'application/json'); body = JSON.stringify(input.body); }
    }
    let response: Response;
    try { response = await fetcher(`${base}${path}`, { method: method!, headers, signal: input?.signal ?? null, ...(body === undefined ? {} : { body }) }); }
    catch (error) {
      if (input?.signal?.aborted) throw error;
      throw new RestError({ code: 'INTERNAL', message: 'Cannot reach the game server. Please try again.' });
    }
    if (!response.ok) {
      let payload: unknown; try { payload = await response.json(); } catch { payload = null; }
      const error = readAppError(payload) ?? { code: response.status === 401 ? 'UNAUTHORIZED' : 'INTERNAL', message: `Request failed (${response.status}).` };
      if (error.code === 'UNAUTHORIZED' && hostToken) store.rejectHostToken(hostToken, input?.code ?? 'HOST');
      throw new RestError(error, response.status);
    }
    if (route === 'GET /api/rooms/:code/export.csv') return await response.text() as RestContract[K]['response'];
    if (route === 'GET /api/rooms/:code/announcement') return (response.status === 204 ? null : await response.arrayBuffer()) as RestContract[K]['response'];
    if (route === 'GET /media/:file') return { contentType: response.headers.get('Content-Type') ?? 'application/octet-stream', bytes: new Uint8Array(await response.arrayBuffer()) } as RestContract[K]['response'];
    try { return await response.json() as RestContract[K]['response']; }
    catch { throw new RestError({ code: 'INTERNAL', message: 'The server returned an unreadable response.' }, response.status); }
  }
  return {
    request,
    health: () => request('GET /api/health'),
    async login(password: string) { const result = await request('POST /api/host/login', { body: { password } }); store.setHostToken(result.hostToken); return result; },
    verifyHost: () => request('GET /api/host/verify'),
    network: () => request('GET /api/host/network'),
    listRooms: () => request('GET /api/rooms'),
    async createRoom(body: CreateRoomRequest = {}) { const result = await request('POST /api/rooms', { body }); const current = token(); if (current) store.setHostToken(current, result.roomCode); return result; },
    publicRoom: (code: string) => request('GET /api/rooms/:code/public', { code }),
    announcement: (code: string, version: number, signal?: AbortSignal) => request('GET /api/rooms/:code/announcement', { code, query: { version }, signal }),
    async join(code: string, body: JoinRequest) { const result = await request('POST /api/rooms/:code/players', { code, body }); store.setPlayer(code, result); return result; },
    async rejoin(code: string, body: RejoinRequest) { const result = await request('POST /api/rooms/:code/rejoin', { code, body }); store.setPlayer(code, result); return result; },
    exportJson: (code: string) => request('GET /api/rooms/:code/export.json', { code }),
    exportCsv: (code: string) => request('GET /api/rooms/:code/export.csv', { code }),
    addBots: (code: string, count = 22) => request('POST /api/rooms/:code/bots', { code, body: { count } }),
    removeBots: (code: string) => request('DELETE /api/rooms/:code/bots', { code }),
    getBank: () => request('GET /api/host/bank'),
    replaceBank: (body: ReplaceBankRequest) => request('PUT /api/host/bank', { body }),
    resetBank: () => request('POST /api/host/bank/reset'),
    uploadImage: (body: UploadImageRequest) => request('POST /api/host/images', { body }),
    media: (file: string) => request('GET /media/:file', { file }),
    mediaUrl: (file: string) => `${base}${REST_ROUTES.media.replace(':file', encodeURIComponent(file))}`,
  };
}
export type RestClient = ReturnType<typeof createRestClient>;
