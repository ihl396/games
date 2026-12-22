import { z } from 'zod';
import { LIMITS } from './constants';

const points = z.number().int().nonnegative().max(1_000_000);
export const placementScoringSchema = z.object({ exact: points, places: z.tuple([points, points, points]) }).strict();
export type PlacementScoring = z.infer<typeof placementScoringSchema>;
const seconds = z.number().int().min(1).max(LIMITS.maxTimerSeconds);
const volume = z.number().min(0).max(1);
export const gameSettingsSchema = z.object({
  maxTeams: z.number().int().min(2).max(10),
  teamCapacity: z.number().int().min(1).max(8),
  scoring: z.object({ standard: placementScoringSchema, showcase: placementScoringSchema, higherLowerCorrect: points }).strict(),
  timersSeconds: z.object({ single: seconds, cart: seconds, higherLower: seconds, showcase: seconds, tiebreaker: seconds }).strict(),
  extendSeconds: seconds,
  reopenSeconds: seconds,
  bidGraceMs: z.number().int().min(0).max(LIMITS.maxBidGraceMs),
  prizes: z.tuple([
    z.object({ place: z.literal(1), name: z.string().trim().min(1).max(120) }).strict(),
    z.object({ place: z.literal(2), name: z.string().trim().min(1).max(120) }).strict(),
    z.object({ place: z.literal(3), name: z.string().trim().min(1).max(120) }).strict(),
  ]),
  audio: z.object({
    muted: z.boolean(), volume,
    // Older rooms omit track settings. Each track starts enabled at the full master level.
    music: z.boolean().optional(), announcer: z.boolean().optional(), effects: z.boolean().optional(),
    musicVolume: volume.optional(), announcerVolume: volume.optional(), effectsVolume: volume.optional(),
  }).strict(),
  publicBaseUrl: z.string().url().refine(value => /^https?:\/\//.test(value), 'Expected an HTTP(S) URL').nullable(),
}).strict();
export type GameSettings = z.infer<typeof gameSettingsSchema>;
/** Patches are shallow: replace each supplied top-level value in full. */
export const gameSettingsPatchSchema = gameSettingsSchema.partial().strict();
export type GameSettingsPatch = z.infer<typeof gameSettingsPatchSchema>;
export const LOBBY_ONLY_SETTINGS = ['maxTeams', 'teamCapacity', 'scoring'] as const satisfies readonly (keyof GameSettings)[];
export const DEFAULT_GAME_SETTINGS: GameSettings = {
  maxTeams: 6, teamCapacity: 4,
  scoring: { standard: { exact: 200, places: [100, 60, 30] }, showcase: { exact: 600, places: [300, 180, 90] }, higherLowerCorrect: 50 },
  timersSeconds: { single: 30, cart: 45, higherLower: 15, showcase: 90, tiebreaker: 20 },
  extendSeconds: 15, reopenSeconds: 15, bidGraceMs: 500,
  prizes: [{ place: 1, name: 'Snoopy Christmas Blanket' }, { place: 2, name: 'Ugly Sweater Hot Chocolate Set' }, { place: 3, name: 'Christmas Mug' }],
  audio: { muted: false, volume: 0.8 }, publicBaseUrl: null,
};
export function defaultGameSettings(): GameSettings { return structuredClone(DEFAULT_GAME_SETTINGS); }
