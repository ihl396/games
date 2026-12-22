import { z } from 'zod';
import { productSchema, slugSchema } from './content';
import { bidCentsSchema, centsSchema } from './money';
import { gameSettingsPatchSchema } from './settings';

export const idSchema = z.string().min(1).max(128);
export const bidValueSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('price'), amountCents: bidCentsSchema }).strict(),
  z.object({ kind: z.literal('choice'), choice: z.enum(['higher', 'lower']) }).strict(),
]);
export type BidValue = z.infer<typeof bidValueSchema>;
export type PriceBid = Extract<BidValue, { kind: 'price' }>;
export type ChoiceBid = Extract<BidValue, { kind: 'choice' }>;
const name = z.string().min(1).max(256); // Canonical sanitisation and uniqueness are engine responsibilities.
const seconds = z.number().int().min(1).max(3600).optional();
/** commandId is client-generated and stable across retries, scoped to the authenticated actor. */
const command = <T extends string, S extends z.ZodRawShape>(type: T, shape: S) => z.object({ type: z.literal(type), commandId: idSchema, ...shape }).strict();
export const productPatchSchema = productSchema.omit({ id: true }).partial().strict().refine(value => Object.keys(value).length > 0, 'Empty product patch');
/** Only presentation text and higher/lower proposed prices are editable; type and product references stay frozen. */
export const questionPatchSchema = z.object({ title: z.string().min(1).optional(), subtitle: z.string().nullable().optional(), proposedPriceCents: centsSchema.optional() }).strict().refine(value => Object.keys(value).length > 0, 'Empty question patch');
export type ProductPatch = z.infer<typeof productPatchSchema>;
export type QuestionPatch = z.infer<typeof questionPatchSchema>;
export const hostCommandSchema = z.discriminatedUnion('type', [
  command('settings.update', { patch: gameSettingsPatchSchema }),
  command('registration.set', { open: z.boolean() }),
  command('team.create', { name }), command('team.rename', { teamId: idSchema, name }), command('team.delete', { teamId: idSchema }),
  command('player.move', { playerId: idSchema, teamId: idSchema.nullable() }), command('player.remove', { playerId: idSchema }), command('player.rename', { playerId: idSchema, name }),
  command('captain.set', { teamId: idSchema, playerId: idSchema }), command('player.issueRejoin', { playerId: idSchema }),
  command('lineup.reload', {}), command('lineup.move', { questionId: idSchema, toIndex: z.number().int().nonnegative() }),
  // Full room permutation: each official round in turn, then backups, then tiebreakers.
  command('lineup.reorder', { questionIds: z.array(slugSchema).min(1) }),
  command('lineup.swap', { questionId: idSchema, backupQuestionId: idSchema }),
  command('lineup.editProduct', { productId: idSchema, patch: productPatchSchema }), command('lineup.editQuestion', { questionId: idSchema, patch: questionPatchSchema }),
  command('game.start', {}), command('round.begin', {}), command('question.present', {}), command('question.presentNext', {}),
  command('bidding.open', {}), command('timer.pause', {}), command('timer.resume', {}), command('timer.extend', { seconds }),
  command('bidding.close', {}), command('bidding.reopen', { seconds }), command('bid.unlock', { teamId: idSchema }),
  command('bids.reveal', {}), command('rebid.start', {}), command('price.reveal', {}), command('price.revealNext', {}),
  command('results.show', {}), command('leaderboard.show', {}), command('game.next', {}),
  command('question.invalidate', { replaceWithBackup: z.boolean() }),
  command('score.adjust', { teamId: idSchema, deltaPoints: z.number().int().safe(), reason: z.string().trim().min(1).max(500) }),
  command('tiebreaker.start', { place: z.union([z.literal(1), z.literal(2), z.literal(3)]) }),
  command('final.start', {}), command('final.next', {}), command('game.end', {}), command('game.reset', { keepRoster: z.boolean() }), command('display.reload', {}),
]);
export type HostCommand = z.infer<typeof hostCommandSchema>;
export const playerCommandSchema = z.discriminatedUnion('type', [
  command('team.create', { name }), command('team.join', { teamId: idSchema }), command('team.leave', {}),
  command('suggestion.set', { value: bidValueSchema }), command('bid.submit', { value: bidValueSchema }), command('captain.claim', {}),
]);
export type PlayerCommand = z.infer<typeof playerCommandSchema>;
export const ERROR_CODES = ['BAD_REQUEST', 'UNAUTHORIZED', 'FORBIDDEN', 'NOT_FOUND', 'ROOM_NOT_FOUND', 'REGISTRATION_CLOSED', 'NAME_INVALID', 'NAME_TAKEN', 'TEAM_FULL', 'TEAM_LIMIT_REACHED', 'TEAM_NAME_TAKEN', 'NOT_ON_TEAM', 'NOT_CAPTAIN', 'NOT_ELIGIBLE', 'INVALID_STATE', 'BIDDING_CLOSED', 'PAUSED', 'ALREADY_LOCKED', 'INVALID_BID', 'RATE_LIMITED', 'CONFLICT', 'INTERNAL'] as const;
export const errorCodeSchema = z.enum(ERROR_CODES);
export type ErrorCode = typeof ERROR_CODES[number];
export interface AppError { code: ErrorCode; message: string }
export type Ack<T = undefined> = { ok: true; data?: T } | { ok: false; error: AppError };
export interface HostCommandData {
  rejoin?: {
    playerId: string;
    /** Canonical player-page link produced by shared buildPlayerPageUrl with the one-time token. */
    rejoinUrl: string;
    expiresAt: number;
  };
}
