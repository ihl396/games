import { describe, expect, it } from 'vitest';
import { dialogue, presentLine, priceLine, winnerLine } from './dialogue';
import { defaultGameSettings } from './settings';
import type { TeamQuestionResult, TiebreakResult } from './results';
import type { DisplayView, PublicActiveQuestion, PublicProduct, PublicQuestion } from './views';

const product: PublicProduct = {
  id: 'lamp', name: 'Snowman Lamp V800 — White', brand: '', description: 'A little light',
  packageSize: '', specs: [], category: 'household', retailer: '', membershipPricing: false, imageUrl: '',
};
const teaser = {
  id: 'q', type: 'single' as const, roundId: null, questionNumber: 1, questionCount: 5,
  attempt: 1 as const, eligibleTeamIds: ['a', 'b', 'c'],
};
const presented = { ...teaser, question: { id: 'q', type: 'single' as const, product }, presentationStep: 0 };
const locked = { ...presented, lockedTeamIds: [], timer: { status: 'idle' as const, durationMs: 30_000 } };
const bids = { ...locked, answers: [], allOver: false };
const revealedPrices = { items: [], totalRevealed: true as const, actualTotalCents: 12_345, higherLowerAnswer: null };
const results = { ...bids, stage: 'results' as const, revealedPrices, results: [] };

function screen(activeQuestion: PublicActiveQuestion | null): DisplayView {
  return {
    role: 'display', phase: 'question', roomCode: 'AAAAAA', version: 1, serverNow: 1, registrationOpen: false,
    settings: defaultGameSettings(), players: [], leaderboard: [], round: null, joinUrl: '', final: null,
    teams: Object.entries({ a: 'Red Robins', b: 'IceSkaters_21', c: 'The Sleighers' }).map(([id, name]) =>
      ({ id, name, colour: 'red', icon: 'tree', memberIds: [], captainId: null, totalPoints: 0 })),
    tiebreakResults: [], activeQuestion,
  };
}

function team(teamId: string, outcome: TeamQuestionResult['outcome'], rank: number | null = null): TeamQuestionResult {
  return { teamId, outcome, rank, points: 0, differenceCents: null };
}

describe('public announcer lines', () => {
  it('uses the current product name, skipping long model numbers and packaging', () => {
    const current = screen({ ...presented, stage: 'presenting' });
    expect(dialogue(current)).toMatch(/Snowman Lamp!$/);
    expect(presentLine({ ...presented.question, product: { ...product, name: 'Le Creuset Dutch Oven' } }))
      .toMatch(/Luh Kroo Zay Dutch Oven!/);
    expect(dialogue({ ...current, phase: 'leaderboard' })).toBeNull();
  });

  it('introduces only the current showcase item, then the entire package or cart', () => {
    const items = [product, { ...product, name: 'Candy Cane' }].map(product => ({ product, quantity: 1 }));
    const question: PublicQuestion = { id: 'q', type: 'showcase', title: 'Snow Day', subtitle: null, items };
    const display = { ...presented, stage: 'presenting' as const, type: question.type, question };
    expect(dialogue(screen({ ...display, question: { ...question, items: items.slice(0, 1) } }))).toBe('First up, Snowman Lamp!');
    expect(dialogue(screen({ ...display, presentationStep: 1 }))).toBe('Next, Candy Cane!');
    expect(dialogue(screen({ ...display, presentationStep: 2 }))).toContain('Snow Day');
    expect(presentLine({ ...question, type: 'cart' })).toContain('cart! Snow Day');
  });

  it('stays silent during bids, when revealing guesses, and until the full price is public', () => {
    expect(dialogue(screen(null))).toBeNull();
    expect(dialogue(screen({ ...teaser, stage: 'preview' }))).toBeNull();
    for (const stage of ['bidding', 'closed', 'bids_revealed'] as const) {
      expect(dialogue(screen({ ...bids, stage }))).toBeNull();
    }
    const items = [{ productId: 'lamp', quantity: 1, unitPriceCents: 999, subtotalCents: 999 }];
    expect(dialogue(screen({ ...bids, stage: 'price_reveal', revealedPrices: { items, totalRevealed: false } }))).toBeNull();
    expect(dialogue(screen({ ...bids, stage: 'price_reveal', revealedPrices })))
      .toBe('The actual price is one hundred twenty-three dollars and forty-five cents!');
  });

  it('reads exact currency, omitting zero units and using the revealed direction', () => {
    expect(priceLine('cart', 101)).toBe('Your cart comes to one dollar and one cent!');
    expect(priceLine('single', 9)).toBe('The actual price is nine cents!');
    expect(priceLine('showcase', 102_000)).toBe('The showcase is worth one thousand twenty dollars!');
    const question = { ...presented.question, type: 'higher_lower' as const, proposedPriceCents: 999 };
    expect(presentLine(question)).toBe('Snowman Lamp! Higher or lower?');
    expect(dialogue(screen({
      ...bids, stage: 'price_reveal', question, type: question.type,
      revealedPrices: { ...revealedPrices, actualTotalCents: 810, higherLowerAnswer: 'lower' },
    }))).toBe("It's lower! eight dollars and ten cents!");
  });

  it('names the winning bid even with zero configured points, preserves ties, and skips misses', () => {
    const call = (...entries: TeamQuestionResult[]) => dialogue(screen({ ...results, results: entries }));
    expect(call(team('b', 'qualifying', 2), team('c', 'exact', 1))).toBe('This round goes to The Slayers!');
    expect(call(team('a', 'qualifying', 1), team('b', 'qualifying', 1))).toBe("It's a tie! Red Robins and Ice Skaters twenty-one!");
    expect(call(team('b', 'over'), team('a', 'missing'))).toBe('No winning bid this time.');
  });

  it('recognizes every correct higher/lower choice even without ranks', () => {
    const question = { ...presented.question, type: 'higher_lower' as const, proposedPriceCents: 999 };
    expect(dialogue(screen({
      ...results, type: question.type, question, results: [team('a', 'correct'), team('b', 'incorrect'), team('c', 'correct')],
    }))).toBe('You got it, Red Robins and The Slayers!');
  });

  it('uses the current tiebreak result only, ignoring rank one for a missing bid', () => {
    const question = { ...presented.question, type: 'tiebreaker' as const };
    const view = screen({ ...results, type: question.type, question, attempt: 2 });
    const old: TiebreakResult = {
      id: 'old', attempt: 1, questionId: 'q', scoreRevision: 1, place: 2, teamIds: ['a', 'b', 'c'], completedAt: 1,
      entries: [{ teamId: 'b', differenceCents: 1, rank: 1 }],
    };
    view.tiebreakResults = [old, { ...old, attempt: 2, questionId: 'different' }];
    expect(dialogue(view)).toBeNull();
    const current = { ...old, attempt: 2, entries: [{ teamId: 'a', differenceCents: 50, rank: 1 }] };
    view.tiebreakResults.push(current);
    expect(dialogue(view)).toBe('The tiebreaker goes to Red Robins!');
    current.entries.push({ teamId: 'c', differenceCents: 50, rank: 1 });
    expect(dialogue(view)).toBe('Still tied! Red Robins and The Slayers!');
    view.tiebreakResults = [{ ...current, entries: [{ teamId: 'a', differenceCents: null, rank: 1 }] }];
    expect(dialogue(view)).toBe('No winning bid this time.');
  });

  it('uses the displayed podium rank, including ties and skipped places', () => {
    const view = screen(null);
    view.phase = 'final';
    view.final = {
      step: 'intro', awards: [],
      stats: {
        questionsPlayed: 0, bidsPlaced: 0, exactBids: 0, overbids: 0, closestBids: [], biggestOverbids: [],
        higherLower: { correct: 0, submitted: 0, possible: 0, accuracy: null },
      },
    };
    view.leaderboard = [
      { teamId: 'c', rank: 1, totalPoints: 10 }, { teamId: 'a', rank: 1, totalPoints: 10 }, { teamId: 'b', rank: 3, totalPoints: 0 },
    ];
    expect(dialogue(view)).toBeNull();
    view.final.step = 'third';
    expect(dialogue(view)).toBe('In third place, Ice Skaters twenty-one!');
    view.final.step = 'second';
    expect(dialogue(view)).toBeNull();
    view.final.step = 'first';
    expect(dialogue(view)).toContain('our champions, The Slayers and Red Robins!');
  });

  it('makes custom names easier to speak without changing the display', () => {
    expect(winnerLine(['❄️TeamUSA_07 & Co'], 'single')).toContain('Team U S A zero seven and Co!');
    expect(winnerLine(['JoséAndAna42'], 'single')).toContain('José And Ana forty-two!');
    expect(winnerLine(['❤️'], 'single')).toContain('our mystery team!');
  });
});
