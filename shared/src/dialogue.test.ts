import { describe, expect, it } from 'vitest';
import { dialogue, presentLine, priceLine, recordedResult, winnerLine } from './dialogue';
import { defaultGameSettings } from './settings';
import type { TeamQuestionResult, TiebreakResult } from './results';
import type { DisplayView, LockedAnswer, PublicActiveQuestion, PublicProduct, PublicQuestion } from './views';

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

function bid(teamId: string, amountCents: number): LockedAnswer {
  return { teamId, value: { kind: 'price', amountCents } };
}

describe('public announcer lines', () => {
  it('uses the current product name, skipping long model numbers and packaging', () => {
    const current = screen({ ...presented, stage: 'presenting' });
    expect(dialogue(current)).toMatch(/Snowman Lamp!$/);
    expect(recordedResult(current)).toBeNull();
    expect(presentLine({ ...presented.question, product: { ...product, name: 'Le Creuset Dutch Oven' } }))
      .toMatch(/Luh Kroo Zay Dutch Oven!/);
    expect(dialogue({ ...current, phase: 'leaderboard' })).toBeNull();
  });

  it.each([
    ['2027 Mazda3 Sedan 2.5 S', 'Mazda three sedan, two point five S'],
    ['2027 Mazda MX-5 Miata Sport', 'Mazda M X five Miata Sport'],
    ['2027 Mazda CX-90 3.3 Turbo Select', 'Mazda C X ninety, three point three Turbo Select'],
  ])('keeps the model and trim audible for %s', (name, spoken) => {
    expect(presentLine({ ...presented.question, product: { ...product, name } })).toContain(spoken + '!');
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

  it('separates the price reveal from the first-place bid and ignores the answer order', () => {
    const answers = [bid('a', 12_346), bid('b', 10_000), bid('c', 12_001)];
    const price = screen({ ...bids, answers, stage: 'price_reveal', revealedPrices });
    expect(recordedResult(price)).toBeNull();
    expect(dialogue(price)).toBe('The actual price is one hundred twenty-three dollars and forty-five cents!');
    const view = screen({
      ...results, answers, results: [team('b', 'qualifying', 2), team('c', 'qualifying', 1), team('a', 'over')],
    });
    expect(dialogue(view)).toBe('The Slayers won with a bid of one hundred twenty dollars and one cent!');
    expect(recordedResult(view)).toBe('This round goes to The Slayers!');
  });

  it.each(['cart', 'showcase'] as const)('announces the winning %s bid only once for shared first place', type => {
    const question = { id: 'q', type, title: 'Lights', subtitle: null, items: [{ product, quantity: 2 }] };
    const view = screen({
      ...results, type, question, answers: [bid('c', 12_345), bid('a', 12_345), bid('b', 11_111)],
      results: [team('a', 'exact', 1), team('c', 'exact', 1), team('b', 'qualifying', 3)],
    });
    expect(dialogue(view)).toBe("It's a tie! Red Robins and The Slayers each bid one hundred twenty-three dollars and forty-five cents!");
    expect(recordedResult(view)).toBe("It's a tie! Red Robins and The Slayers!");
  });

  it('never substitutes a losing answer or retail price for a missing bid', () => {
    const view = screen({
      ...results, answers: [bid('c', 99_999)], results: [team('c', 'over'), team('b', 'missing')],
    });
    expect(dialogue(view)).toBe('No winning bid this time.');
    expect(recordedResult(view)).toBe(dialogue(view));
    const missing = screen({
      ...results, answers: [bid('b', 123)], results: [team('a', 'qualifying', 1), team('b', 'qualifying', 2)],
    });
    expect(dialogue(missing)).toBe('This round goes to Red Robins!');
  });

  it('recognizes every correct higher/lower choice even without ranks', () => {
    const question = { ...presented.question, type: 'higher_lower' as const, proposedPriceCents: 999 };
    expect(dialogue(screen({
      ...results, type: question.type, question, results: [team('a', 'correct'), team('b', 'incorrect'), team('c', 'correct')],
    }))).toBe('You got it, Red Robins and The Slayers!');
  });

  it.each(['higher', 'lower'] as const)('speaks the correct %s choice without inventing a price bid', choice => {
    const question = { ...presented.question, type: 'higher_lower' as const, proposedPriceCents: choice === 'higher' ? 999 : 19_999 };
    const view = screen({
      ...results, type: question.type, question, revealedPrices: { ...revealedPrices, higherLowerAnswer: choice },
      answers: [
        { teamId: 'b', value: { kind: 'choice', choice: choice === 'higher' ? 'lower' : 'higher' } },
        { teamId: 'c', value: { kind: 'choice', choice } }, { teamId: 'a', value: { kind: 'choice', choice } },
      ],
      results: [team('a', 'correct'), team('b', 'incorrect'), team('c', 'correct')],
    });
    expect(dialogue(view)).toBe(`Red Robins and The Slayers picked ${choice} and nailed it!`);
    expect(recordedResult(view)).toBe('You got it, Red Robins and The Slayers!');
  });

  it('uses the current tiebreak result only, ignoring rank one for a missing bid', () => {
    const question = { ...presented.question, type: 'tiebreaker' as const };
    const view = screen({
      ...results, type: question.type, question, attempt: 2,
      answers: [bid('c', 12_395), bid('b', 11_999), bid('a', 12_295)],
    });
    const old: TiebreakResult = {
      id: 'old', attempt: 1, questionId: 'q', scoreRevision: 1, place: 2, teamIds: ['a', 'b', 'c'], completedAt: 1,
      entries: [{ teamId: 'b', differenceCents: 1, rank: 1 }],
    };
    view.tiebreakResults = [old, { ...old, attempt: 2, questionId: 'different' }];
    expect(dialogue(view)).toBeNull();
    const current = { ...old, attempt: 2, entries: [{ teamId: 'a', differenceCents: 50, rank: 1 }] };
    view.tiebreakResults.push(current);
    expect(dialogue(view)).toBe('Red Robins won the tiebreaker with a bid of one hundred twenty-two dollars and ninety-five cents!');
    expect(recordedResult(view)).toBe('The tiebreaker goes to Red Robins!');
    current.entries.push({ teamId: 'c', differenceCents: 50, rank: 1 });
    expect(dialogue(view)).toBe('Still tied! Red Robins bid one hundred twenty-two dollars and ninety-five cents! The Slayers bid one hundred twenty-three dollars and ninety-five cents!');
    expect(recordedResult(view)).toBe('Still tied! Red Robins and The Slayers!');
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
    expect(dialogue(view)).toBe('With ten points, give it up for our champions, The Slayers and Red Robins!');
    expect(recordedResult(view)).toBe('Give it up for our champions, The Slayers and Red Robins!');
    view.leaderboard = [{ teamId: 'a', rank: 1, totalPoints: 1 }];
    expect(dialogue(view)).toBe('With one point, give it up for our champions, Red Robins!');
    view.leaderboard[0]!.totalPoints = 0;
    expect(dialogue(view)).toContain('With zero points,');
    view.leaderboard[0]!.totalPoints = -25;
    expect(dialogue(view)).toContain('With minus twenty-five points,');
  });

  it('makes custom names easier to speak without changing the display', () => {
    expect(winnerLine(['❄️TeamUSA_07 & Co'], 'single')).toContain('Team U S A zero seven and Co!');
    expect(winnerLine(['JoséAndAna42'], 'single')).toContain('José And Ana forty-two!');
    expect(winnerLine(['❤️'], 'single')).toContain('our mystery team!');
  });

  it('keeps long numerical team ties concise while retaining every name', () => {
    const names = ['Pines', 'Bells', 'Cookies', 'Holly', 'Snow'].map(name => `${name}_1234567890`);
    const line = winnerLine(names, 'single', names.map(() => ({ kind: 'price', amountCents: 3_050 })));
    for (const name of names) expect(line).toContain(name.replace('_', ' '));
    expect(line).toContain('each bid thirty dollars and fifty cents!');
  });
});
