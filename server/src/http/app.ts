import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { ErrorRequestHandler, Express, Request, RequestHandler } from 'express';
import helmet from 'helmet';
import multer from 'multer';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { canFinishAnnouncement } from '../../../shared/src/announcement';
import { dialogue, recordedResult } from '../../../shared/src/dialogue';
import {
  addBotsRequestSchema, createRoomRequestSchema, hostLoginRequestSchema, joinRequestSchema,
  PAGE_ROUTES, rejoinRequestSchema, REST_ROUTES, roomCodeSchema,
} from '../../../shared/src/index';
import type { HealthResponse, HostVerifyResponse, PublicRoomResponse, ReplaceBankResponse, UploadImageRequest } from '../../../shared/src/index';
import type { HttpDependencies } from '../contracts/http';
import type { HostSession } from '../contracts/persistence';
import { announcementAudio } from './content';
import { exportCsv } from './csv';
import { ackData, HttpError, sendError } from './errors';
import { MAX_IMAGE_BYTES } from './images';

export const LOGIN_LIMIT = 5;
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;
export const JOIN_LIMIT = 120;
export const JOIN_WINDOW_MS = 60 * 1000;

const parse = <Output, Input>(schema: z.ZodType<Output, z.ZodTypeDef, Input>, input: unknown): Output => {
  const result = schema.safeParse(input);
  if (!result.success) throw new HttpError('BAD_REQUEST', result.error.issues.map(issue => `${issue.path.join('.') || 'request'}: ${issue.message}`).join('; '));
  return result.data;
};
const code = (request: Request) => parse(roomCodeSchema, request.params.code);
const roomNotFound = () => new HttpError('ROOM_NOT_FOUND', 'Room not found');
const announcementQuery = z.object({ version: z.string().regex(/^\d+$/).optional() }).strict();

export function createHttpApp({ config, runtime, content, auth, bots, synthesize }: HttpDependencies): Express {
  const app = express();
  const boot = process.hrtime.bigint();
  app.disable('x-powered-by');
  app.set('trust proxy', false);
  app.use(helmet({
    strictTransportSecurity: false,
    crossOriginOpenerPolicy: false,
    originAgentCluster: false,
    contentSecurityPolicy: { directives: {
      'upgrade-insecure-requests': null,
      // Explicit ws: is needed by browsers that do not match a same-origin WebSocket to 'self'.
      'connect-src': ["'self'", 'ws:', 'wss:'],
    } },
  }));
  app.use('/api', (_request, response, next) => { response.set('Cache-Control', 'no-store'); next(); });
  const json = express.json({ limit: '5mb' });
  const host: RequestHandler = (request, response, next) => {
    const bearer = /^Bearer ([A-Za-z0-9_-]+)$/i.exec(request.get('Authorization') ?? '');
    const session = bearer ? auth.verify(bearer[1]!) : null;
    if (!session) throw new HttpError('UNAUTHORIZED', 'Host authentication required');
    response.locals.hostSession = session;
    next();
  };
  const limiter = (windowMs: number, limit: number, skipSuccessfulRequests = false) => rateLimit({
    windowMs, limit, skipSuccessfulRequests, standardHeaders: 'draft-8', legacyHeaders: false,
    // Forwarded headers are deliberately ignored: an untrusted caller cannot change its IP bucket.
    validate: { xForwardedForHeader: false, forwardedHeader: false },
    handler: (_request, response) => sendError(response, { code: 'RATE_LIMITED', message: 'Too many attempts; please try again later' }),
  });
  const loginLimit = limiter(LOGIN_WINDOW_MS, LOGIN_LIMIT, true);
  const joinLimit = limiter(JOIN_WINDOW_MS, JOIN_LIMIT);
  const rejoinLimit = limiter(JOIN_WINDOW_MS, JOIN_LIMIT);
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_IMAGE_BYTES, files: 1, fields: 0, parts: 2, fieldNameSize: 100, headerPairs: 100 },
    fileFilter: (_request, file, callback) => {
      if (['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) callback(null, true);
      else callback(new HttpError('BAD_REQUEST', 'Only JPEG, PNG and WebP images are accepted'));
    },
  }).single('image');
  const parseImage: RequestHandler = (request, response, next) => {
    upload(request, response, (error: unknown) => {
      if (error instanceof Error && /^(Multipart: |Malformed part header|Unexpected end of (form|file))/.test(error.message)) {
        next(new HttpError('BAD_REQUEST', 'Invalid multipart image body'));
      } else next(error);
    });
  };

  app.get(REST_ROUTES.health, (_request, response) => {
    response.json({ ok: true, version: config.version, uptimeSeconds: Number(process.hrtime.bigint() - boot) / 1e9 } satisfies HealthResponse);
  });
  app.post(REST_ROUTES.hostLogin, loginLimit, json, (request, response) => {
    response.json(ackData(auth.login(parse(hostLoginRequestSchema, request.body).password)));
  });
  app.get(REST_ROUTES.hostVerify, host, (_request, response) => {
    response.json({ ok: true } satisfies HostVerifyResponse);
  });
  app.get(REST_ROUTES.hostNetwork, host, (_request, response) => {
    // This route has no room selector in the REST contract. Use the most recently edited live room.
    const current = runtime.rooms.listRooms().rooms.filter(room => room.phase !== 'ended')
      .sort((left, right) => right.updatedAt - left.updatedAt || left.roomCode.localeCompare(right.roomCode))[0];
    response.json(auth.network(current ? runtime.rooms.getRoom(current.roomCode)?.settings : undefined));
  });
  app.get(REST_ROUTES.rooms, host, (_request, response) => response.json(runtime.rooms.listRooms()));
  app.post(REST_ROUTES.rooms, host, json, (request, response) => {
    response.status(201).json(ackData(runtime.rooms.createRoom(parse(createRoomRequestSchema, request.body))));
  });
  app.get(REST_ROUTES.roomPublic, (request, response) => {
    const room = ackData(runtime.rooms.publicRoom(code(request)));
    // Never serialize a runtime object wholesale across the public secrecy boundary.
    response.json({
      roomCode: room.roomCode, phase: room.phase, registrationOpen: room.registrationOpen,
      teams: room.teams.map(team => ({ id: team.id, name: team.name, freeSeats: team.freeSeats })), canCreateTeam: room.canCreateTeam,
    } satisfies PublicRoomResponse);
  });
  app.get(REST_ROUTES.announcement, async (request, response) => {
    const roomCode = code(request);
    const { version } = parse(announcementQuery, request.query);
    // project() assumes a known room. Check existence without reading private room state.
    ackData(runtime.rooms.publicRoom(roomCode));
    const view = runtime.rooms.project({ role: 'display', roomCode });
    if (view.role !== 'display' || view.roomCode !== roomCode) throw roomNotFound();
    if (version !== undefined && version !== String(view.version)) return response.status(204).end();
    const line = dialogue(view);
    if (!line) return response.status(204).end();
    let audio = announcementAudio(config.contentDir, line);
    if (!audio?.length && synthesize) {
      audio = await synthesize(line).catch(() => null);
      if (!runtime.rooms.publicRoom(roomCode).ok) return response.status(204).end();
      const current = runtime.rooms.project({ role: 'display', roomCode });
      if (current.role !== 'display' || !canFinishAnnouncement(view, current, line)) return response.status(204).end();
    }
    if (!audio?.length) {
      // A portable install may only have Ryan's original, name-only recordings.
      const fallback = recordedResult(view);
      if (fallback && fallback !== line) audio = announcementAudio(config.contentDir, fallback);
    }
    if (!audio?.length) return response.status(204).end();
    response.type('audio/mpeg').send(audio);
  });
  app.post(REST_ROUTES.players, joinLimit, json, (request, response) => {
    response.json(ackData(runtime.rooms.join(code(request), parse(joinRequestSchema, request.body))));
  });
  app.post(REST_ROUTES.rejoin, rejoinLimit, json, (request, response) => {
    response.json(ackData(runtime.rooms.rejoin(code(request), parse(rejoinRequestSchema, request.body))));
  });
  app.get(REST_ROUTES.exportJson, host, (request, response) => {
    const roomCode = code(request);
    response.attachment(`${roomCode}-results.json`).json(ackData(runtime.rooms.exportRoom(roomCode)));
  });
  app.get(REST_ROUTES.exportCsv, host, (request, response) => {
    const roomCode = code(request);
    const exported = ackData(runtime.rooms.exportRoom(roomCode));
    const state = runtime.rooms.getRoom(roomCode);
    if (!state) throw roomNotFound();
    response.attachment(`${roomCode}-results.csv`).type('text/csv').send(exportCsv(exported, state));
  });
  app.post(REST_ROUTES.bots, host, json, async (request, response) => {
    const roomCode = code(request);
    const { count } = parse(addBotsRequestSchema, request.body);
    if (!runtime.rooms.getRoom(roomCode)) throw roomNotFound();
    // Use the actual listening address, never a public URL or an attacker-controlled Host header.
    const localAddress = (request.socket.localAddress ?? config.host).replace(/^::ffff:/, '');
    const hostname = localAddress.includes(':') ? `[${localAddress}]` : localAddress;
    const baseUrl = `http://${hostname}:${request.socket.localPort ?? config.port}`;
    response.json(await bots.add({ baseUrl, roomCode, count }));
  });
  app.delete(REST_ROUTES.bots, host, async (request, response) => {
    const roomCode = code(request);
    if (!runtime.rooms.getRoom(roomCode)) throw roomNotFound();
    await bots.remove(roomCode);
    const room = runtime.rooms.getRoom(roomCode);
    if (!room) throw roomNotFound();
    const playerIds: string[] = [];
    const session = response.locals.hostSession as HostSession;
    for (const player of Object.values(room.players)) {
      if (!player.isBot || player.removedAt !== null) continue;
      const result = runtime.rooms.applyHostCommand(roomCode, session.id, { type: 'player.remove', commandId: randomUUID(), playerId: player.id });
      if (!result.ok) throw new HttpError(result.error.code, result.error.message);
      playerIds.push(player.id);
    }
    response.json({ playerIds });
  });
  app.get(REST_ROUTES.bank, host, (_request, response) => response.json(content.loadBank()));
  app.put(REST_ROUTES.bank, host, json, (request, response) => {
    const result = content.replaceBank(request.body);
    if (!result.ok) throw new HttpError(result.error.code, result.error.message);
    response.json({ ok: true } satisfies ReplaceBankResponse);
  });
  app.post(REST_ROUTES.bankReset, host, (_request, response) => response.json(content.resetBank()));
  app.post(REST_ROUTES.images, host, parseImage, (request, response) => {
    if (!request.file) throw new HttpError('BAD_REQUEST', 'An image is required in the image field');
    const file = request.file;
    response.status(201).json(content.saveImage({ field: 'image', filename: file.originalname, mimeType: file.mimetype as UploadImageRequest['mimeType'], bytes: file.buffer }));
  });
  app.get(REST_ROUTES.media, (request, response) => {
    const media = content.lookupMedia(String(request.params.file));
    if (!media) throw new HttpError('NOT_FOUND', 'Media not found');
    response.set('Cache-Control', 'public, max-age=86400').type(media.contentType).send(Buffer.from(media.bytes));
  });
  app.use(['/api', '/media'], (_request, response) => sendError(response, { code: 'NOT_FOUND', message: 'Route not found' }));
  app.use(express.static(config.clientDistDir, {
    index: false, dotfiles: 'deny', redirect: false,
    setHeaders(response, filename) {
      response.setHeader('Cache-Control', /[.-][A-Za-z0-9_-]{8,}\.[^.]+$/.test(path.basename(filename)) && path.basename(filename) !== 'index.html'
        ? 'public, max-age=31536000, immutable' : 'no-cache');
      if (path.basename(filename) === 'index.html') response.setHeader('Cache-Control', 'no-store');
    },
  }));
  app.get(Object.values(PAGE_ROUTES), (_request, response) => {
    response.set('Cache-Control', 'no-store');
    if (existsSync(path.join(config.clientDistDir, 'index.html'))) response.sendFile('index.html', { root: config.clientDistDir, dotfiles: 'deny' });
    else response.status(503).type('text').send('Client build is missing. Run npm run build, or use the Vite dev server.');
  });
  app.use((_request, response) => sendError(response, { code: 'NOT_FOUND', message: 'Route not found' }));
  const errors: ErrorRequestHandler = (error: unknown, _request, response, next) => {
    if (response.headersSent) { next(error); return; }
    if (error instanceof HttpError) { sendError(response, { code: error.code, message: error.message }, error.status); return; }
    if (error instanceof multer.MulterError) {
      sendError(response, { code: 'BAD_REQUEST', message: error.code === 'LIMIT_FILE_SIZE' ? 'Image exceeds the 5 MiB limit' : 'Expected exactly one image in the image field' }, error.code === 'LIMIT_FILE_SIZE' ? 413 : 400);
      return;
    }
    if (error instanceof Error && 'type' in error && ['entity.parse.failed', 'entity.too.large', 'encoding.unsupported', 'charset.unsupported', 'request.aborted', 'request.size.invalid'].includes(String(error.type))) {
      sendError(response, { code: 'BAD_REQUEST', message: error.type === 'entity.too.large' ? 'Request body is too large' : 'Invalid JSON body' }, error.type === 'entity.too.large' ? 413 : 400);
      return;
    }
    if (error instanceof URIError) { sendError(response, { code: 'BAD_REQUEST', message: 'Invalid URL encoding' }); return; }
    console.error(error instanceof Error ? error.stack ?? error.message : error);
    sendError(response, { code: 'INTERNAL', message: 'Internal server error' });
  };
  app.use(errors);
  return app;
}
