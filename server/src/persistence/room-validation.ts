import { z } from 'zod';
import {
  bidValueSchema, FINAL_STEPS, gameSettingsSchema, PHASES, productSchema, QUESTION_STAGES,
  TEAM_COLOUR_KEYS, TEAM_ICON_KEYS,
} from '../../../shared/src/index';
import { assertRoomStateInvariants } from '../domain/invariants';
import type { RoomState } from '../domain/room-state';

const attemptNumber = z.union([z.literal(1), z.literal(2)]);
const place = z.union([z.literal(1), z.literal(2), z.literal(3)]);
const roundId = z.enum(['round1', 'round2', 'round3', 'round4']);
const single = z.object({ id: z.string(), type: z.literal('single'), product: productSchema });
const tiebreaker = z.object({ id: z.string(), type: z.literal('tiebreaker'), product: productSchema });
const higherLower = z.object({
  id: z.string(), type: z.literal('higher_lower'), product: productSchema, proposedPriceCents: z.number(),
});
function bundle<T extends 'cart' | 'showcase'>(type: T) {
  return z.object({
    id: z.string(), type: z.literal(type), title: z.string(), subtitle: z.string().nullable(),
    items: z.array(z.object({ product: productSchema, quantity: z.number() })),
  });
}
const cart = bundle('cart');
const showcase = bundle('showcase');
const question = z.discriminatedUnion('type', [single, cart, higherLower, showcase, tiebreaker]);
const attempt = z.object({
  number: attemptNumber, openedAt: z.number().nullable(), closedAt: z.number().nullable(),
  lockedBids: z.record(z.object({
    teamId: z.string(), playerId: z.string(), value: bidValueSchema, lockedAt: z.number(),
  })),
  suggestions: z.record(z.record(z.object({ playerId: z.string(), value: bidValueSchema, updatedAt: z.number() }))),
  allOver: z.boolean(),
});
const leaderboardEntry = z.object({ teamId: z.string(), totalPoints: z.number(), rank: z.number() });

// The diagnostic invariant checker assumes a typed RoomState. Check its complete
// structure first so truncated/valid-JSON corruption cannot escape as a partial room.
const roomSchema: z.ZodType<RoomState> = z.object({
  schemaVersion: z.literal(1), roomCode: z.string(), version: z.number(), createdAt: z.number(),
  updatedAt: z.number(), lastSavedAt: z.number(), scoreRevision: z.number(),
  settings: gameSettingsSchema, registrationOpen: z.boolean(), phase: z.enum(PHASES),
  teams: z.record(z.object({
    id: z.string(), name: z.string(), deletedAt: z.number().nullable(), colour: z.enum(TEAM_COLOUR_KEYS),
    icon: z.enum(TEAM_ICON_KEYS), createdAt: z.number(), memberIds: z.array(z.string()),
    captainId: z.string().nullable(), totalPoints: z.number(),
  })),
  players: z.record(z.object({
    id: z.string(), name: z.string(), removedAt: z.number().nullable(), deviceId: z.string(), tokenHash: z.string(),
    joinedAt: z.number(), teamJoinedAt: z.number().nullable(), teamId: z.string().nullable(), isBot: z.boolean(),
    rejoin: z.object({ tokenHash: z.string(), expiresAt: z.number() }).nullable(),
  })),
  cartSlots: z.union([z.literal(3), z.literal(5)]).optional(),
  lineup: z.object({
    bankGeneratedOn: z.string(),
    rounds: z.tuple([
      z.object({ id: z.literal('round1'), type: z.literal('single'), questions: z.array(single) }),
      z.object({ id: z.literal('round2'), type: z.literal('cart'), questions: z.array(cart) }),
      z.object({ id: z.literal('round3'), type: z.literal('higher_lower'), questions: z.array(higherLower) }),
      z.object({ id: z.literal('round4'), type: z.literal('showcase'), questions: z.array(showcase) }),
    ]),
    backups: z.array(z.discriminatedUnion('type', [single, cart, higherLower, showcase])),
    tiebreakers: z.array(tiebreaker),
  }),
  cursor: z.object({ roundIndex: z.number(), questionIndex: z.number() }).nullable(),
  activeQuestion: z.object({
    questionId: z.string(), stage: z.enum(QUESTION_STAGES), attempt: attemptNumber, presentationStep: z.number(),
    revealProgress: z.object({ revealedItemCount: z.number(), totalRevealed: z.boolean() }),
    timer: z.discriminatedUnion('status', [
      z.object({ status: z.literal('idle'), durationMs: z.number() }),
      z.object({ status: z.literal('running'), durationMs: z.number(), deadlineAt: z.number() }),
      z.object({ status: z.literal('paused'), durationMs: z.number(), remainingMs: z.number() }),
      z.object({ status: z.literal('expired'), durationMs: z.number() }),
    ]),
    currentAttempt: attempt, earlierAttempts: z.array(attempt), eligibleTeamIds: z.array(z.string()),
    tiebreakPlace: place.nullable(),
  }).nullable(),
  history: z.array(z.object({
    questionId: z.string(), question, roundId: roundId.nullable(), eligibleTeamIds: z.array(z.string()),
    attempts: z.array(attempt), finalAttempt: attemptNumber, invalidated: z.boolean(),
    invalidatedAt: z.number().nullable(), completedAt: z.number(), resultSetId: z.string().nullable(),
    results: z.array(z.object({
      teamId: z.string(), points: z.number(), rank: z.number().nullable(),
      outcome: z.enum(['exact', 'qualifying', 'over', 'correct', 'incorrect', 'missing']),
      differenceCents: z.number().nullable(),
    })),
    leaderboardAfter: z.array(leaderboardEntry),
  })),
  scoreLedger: z.array(z.object({
    id: z.string(), teamId: z.string(), points: z.number(), createdAt: z.number(),
    void: z.boolean(), voidReason: z.string().nullable(),
    source: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('question'), questionId: z.string(), attempt: attemptNumber, resultSetId: z.string() }),
      z.object({ kind: z.literal('adjustment'), reason: z.string(), commandId: z.string() }),
    ]),
  })),
  tiebreakResults: z.array(z.object({
    id: z.string(), questionId: z.string(), attempt: z.number(), scoreRevision: z.number(), place,
    teamIds: z.array(z.string()), completedAt: z.number(),
    entries: z.array(z.object({ teamId: z.string(), rank: z.number(), differenceCents: z.number().nullable() })),
  })),
  finalStep: z.enum(FINAL_STEPS).nullable(),
  auditLog: z.array(z.object({
    id: z.string(), at: z.number(), action: z.string(), detail: z.string(), commandId: z.string().nullable(),
    actor: z.discriminatedUnion('role', [
      z.object({ role: z.literal('host'), sessionId: z.string() }),
      z.object({ role: z.literal('player'), playerId: z.string() }),
      z.object({ role: z.literal('system') }),
    ]),
    target: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('room') }),
      z.object({ kind: z.literal('question'), questionId: z.string() }),
      z.object({ kind: z.literal('team'), teamId: z.string() }),
      z.object({ kind: z.literal('player'), playerId: z.string() }),
    ]),
  })),
  commandReceipts: z.array(z.object({
    actorKey: z.string(), commandId: z.string(), at: z.number(), fingerprint: z.string(),
    data: z.union([z.object({}).strict(), z.object({ playerId: z.string() })]).nullable(),
  })),
});

export function validateRoom(value: unknown): asserts value is RoomState {
  const version: unknown = value !== null && typeof value === 'object' && 'schemaVersion' in value
    ? value.schemaVersion : undefined;
  if (version !== 1) {
    throw new Error(`Unsupported room schema version ${String(version)}; this build supports version 1`);
  }
  const result = roomSchema.safeParse(value);
  if (!result.success) {
    throw new Error(`Invalid room state: ${result.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`);
  }
  // Validate, but retain the original JSON rather than Zod's transformed copy.
  assertRoomStateInvariants(value as RoomState);
}
