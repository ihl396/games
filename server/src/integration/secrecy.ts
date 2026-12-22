import { expect } from 'vitest';
import type { HostView, PlayerView, PublicActiveQuestion, RoomView } from '../../../shared/src/index';
import type { GameHarness } from './harness';

/** Inspect the received JSON, including notices/acks and HTTP headers, never a server projection call. */
export function assertWireSecrecy(game: GameHarness) {
  const hosts = new Map<number, HostView>();
  for (const peer of game.peers) for (const view of peer.states) if (view.role === 'host') hosts.set(view.version, view);
  const violations: string[] = [];
  const secretPattern = new RegExp([...game.secrets].map(secret => secret.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'));
  const prices = new Set(game.bank.products.map(product => product.priceCents));
  for (const question of game.bank.questions) if ('items' in question) {
    prices.add(question.items.reduce((total, item) => total + game.bank.products.find(product => product.id === item.productId)!.priceCents * item.quantity, 0));
  }
  const inspect = (payload: unknown, label: string, allowed: Map<string, unknown> = new Map()) => {
    const serialized = JSON.stringify(payload);
    if (secretPattern.test(serialized)) violations.push(`${label}: private string ${serialized.match(secretPattern)?.[0]}`);
    function visit(value: unknown, location: string) {
      if (Array.isArray(value)) { value.forEach((child, index) => visit(child, `${location}.${index}`)); return; }
      if (value && typeof value === 'object') {
        for (const [key, child] of Object.entries(value)) {
          const next = location ? `${location}.${key}` : key;
          if (/^(?:sourceUrl|model|tokenHash|deviceId|password|priceCents|lineup|auditLog|history|commandReceipts)$/.test(key)) violations.push(`${label}: forbidden field ${next}`);
          if (/^(?:actualTotalCents|unitPriceCents|subtotalCents|higherLowerAnswer|proposedPriceCents)$/.test(key)
            && (!allowed.has(next) || allowed.get(next) !== child)) violations.push(`${label}: unrevealed value ${next}=${String(child)}`);
          visit(child, next);
        }
      } else if (typeof value === 'number' && prices.has(value) && !allowed.has(location)) {
        // A guess can equal an actual price; timers, scores, counts and timestamps also share the integer domain.
        const legitimate = /(?:^|\.)(?:amountCents|differenceCents|totalPoints|points|value|rank|version|serverNow|at|updatedAt|joinedAt|durationMs|remainingMs|deadlineAt|uptimeSeconds|count|freeSeats|questionsPlayed|bidsPlaced|exactBids|overbids|submitted|correct|possible)$/.test(location)
          || location.startsWith('settings.') || /^body\.(?:uptimeSeconds|version)$/.test(location);
        if (!legitimate) violations.push(`${label}: unexpected price-valued field ${location}=${value}`);
      }
    }
    visit(payload, '');
  };
  for (const peer of game.peers) {
    if (peer.auth.role === 'host') continue;
    for (const message of peer.wire) {
      const label = `${peer.auth.role} ${message.event} v${message.version}`;
      const allowed = new Map<string, unknown>();
      if (message.event === 'state') {
        const publicView = message.payload as Exclude<RoomView, HostView>;
        const host = hosts.get(publicView.version);
        if (!host) { violations.push(`${label}: no host snapshot for independent reveal oracle`); continue; }
        expect(publicView.teams, label).toEqual(host.teams);
        expect(publicView.leaderboard, label).toEqual(host.leaderboard);
        const active = host.activeQuestion;
        const received: PublicActiveQuestion | null = publicView.activeQuestion;
        expect(received?.stage ?? null, label).toBe(active?.stage ?? null);
        if (active && active.stage !== 'preview' && active.question.type === 'higher_lower') {
          allowed.set('activeQuestion.question.proposedPriceCents', active.question.proposedPriceCents);
        }
        if (active && (active.stage === 'price_reveal' || active.stage === 'results')) {
          const items = 'items' in active.question ? active.question.items : [{ product: active.question.product, quantity: 1 }];
          const expected = items.slice(0, active.revealProgress.revealedItemCount).map(item => ({
            productId: item.product.id, unitPriceCents: item.product.priceCents, quantity: item.quantity, subtotalCents: item.product.priceCents * item.quantity,
          }));
          expect(received && 'revealedPrices' in received ? received.revealedPrices.items : null, label).toEqual(expected);
          expected.forEach((item, index) => {
            allowed.set(`activeQuestion.revealedPrices.items.${index}.unitPriceCents`, item.unitPriceCents);
            allowed.set(`activeQuestion.revealedPrices.items.${index}.subtotalCents`, item.subtotalCents);
          });
          if (active.revealProgress.totalRevealed) {
            allowed.set('activeQuestion.revealedPrices.actualTotalCents', active.actualTotalCents);
            allowed.set('activeQuestion.revealedPrices.higherLowerAnswer', active.higherLowerAnswer);
          }
        }
        if (received && !['bids_revealed', 'price_reveal', 'results'].includes(received.stage)) {
          expect(received, label).not.toHaveProperty('answers');
          expect(received, label).not.toHaveProperty('allOver');
        }
        if (received && 'answers' in received) expect(received.answers, label).toEqual(active?.lockedBids);
        if (received?.stage === 'results') expect(received.results, label).toEqual(active?.results);
        if (received && !['price_reveal', 'results'].includes(received.stage)) expect(received, label).not.toHaveProperty('revealedPrices');
        if (received?.stage === 'preview') expect(received, label).not.toHaveProperty('question');
        if (publicView.role === 'display') expect(publicView, label).not.toHaveProperty('ownTeam');
        else if (publicView.ownTeam) {
          const team = publicView.teams.find(team => team.id === publicView.ownTeam!.teamId)!;
          expect(team.memberIds, label).toContain(publicView.playerId);
          for (const suggestion of publicView.ownTeam.suggestions) expect(team.memberIds, label).toContain(suggestion.playerId);
          expect(publicView.ownTeam.lockedBid, label).toEqual(active?.lockedBids.find(bid => bid.teamId === team.id)?.value ?? null);
        }
      } else if (message.event === 'notice') {
        const notice = message.payload as { audience: { kind: string; teamId?: string; playerId?: string } };
        if (notice.audience.kind === 'team') {
          const view = [...peer.states].reverse().find(view => view.version === message.version) as PlayerView;
          expect(view.role, label).toBe('player');
          expect(view.ownTeam?.teamId, label).toBe(notice.audience.teamId);
        }
      }
      inspect(message.payload, label, allowed);
    }
  }
  for (const response of game.publicHttp) inspect(response.payload, response.route);
  expect(violations, 'No private fields, secret strings, or unrevealed answer/price values may cross the wire').toEqual([]);
}
