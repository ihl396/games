import type { Express } from 'express';
import type { Ack, BankValidationResult, GameSettings, HostLoginResponse, HostNetworkResponse, MediaResponse, QuestionBank, ResolvedLineup, UploadImageRequest, UploadImageResponse } from '../../../shared/src/index';
import type { AppConfig } from '../config';
import type { BotsController } from './bots';
import type { HostSession, PersistenceStore } from './persistence';
import type { Runtime } from './runtime';

export interface ContentRepository {
  loadBank(): QuestionBank;
  validateBank(input: unknown): BankValidationResult;
  replaceBank(input: unknown): Ack;
  resetBank(): QuestionBank;
  resolveLineup(bank?: QuestionBank): ResolvedLineup;
  /** Resolve safe local filenames only, uploaded directory first then shipped/fallback assets. */
  lookupMedia(filename: string): MediaResponse | null;
  saveImage(upload: UploadImageRequest): UploadImageResponse;
}
export interface HostAuth {
  /** Generates/persists/prints a password only if HOST_PASSWORD is absent and none is stored. */
  initialize(): void;
  login(password: string): Ack<HostLoginResponse>;
  verify(hostToken: string): HostSession | null;
  network(settings?: GameSettings): HostNetworkResponse;
}
export interface ContentRepositoryDependencies { config: AppConfig; store: PersistenceStore }
export interface HostAuthDependencies { config: AppConfig; store: PersistenceStore }
export interface HttpDependencies {
  config: AppConfig; runtime: Runtime; content: ContentRepository; auth: HostAuth; bots: BotsController;
  synthesize?: (line: string) => Promise<Buffer | null>;
}
export type ContentRepositoryFactory = (dependencies: ContentRepositoryDependencies) => ContentRepository;
export type HostAuthFactory = (dependencies: HostAuthDependencies) => HostAuth;
/** Host-authorized DELETE /api/rooms/:code/bots first awaits bots.remove(code) to stop its sockets/timers, then uses runtime.rooms.applyHostCommand with normal host player.remove commands for every live room player whose isBot is true. Enumerate persisted room players, never only the controller's returned ids, so removal also works after restart; respond with all removed playerIds. */
export type HttpFactory = (dependencies: HttpDependencies) => Express;
