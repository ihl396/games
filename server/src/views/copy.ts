import type {
  Award, BidHighlight, BidValue, GameSettings, GameStats, LeaderboardEntry, LockedAnswer,
  Product, PublicProduct, PublicQuestion, ResolvedLineup, ResolvedQuestion, TeamQuestionResult,
  TiebreakResult, TimerState,
} from '../../../shared/src/index';
import type { AttemptState } from '../domain/room-state';

// Even typed inputs can carry extra runtime properties. All outgoing objects are rebuilt.
export function copyBid(value: BidValue): BidValue {
  return value.kind === 'price'
    ? { kind: 'price', amountCents: value.amountCents }
    : { kind: 'choice', choice: value.choice };
}

export function copyBids(attempt: AttemptState): LockedAnswer[] {
  return Object.values(attempt.lockedBids).map(bid => ({ teamId: bid.teamId, value: copyBid(bid.value) }));
}

export function copyTimer(timer: TimerState): TimerState {
  switch (timer.status) {
    case 'running': return { status: 'running', durationMs: timer.durationMs, deadlineAt: timer.deadlineAt };
    case 'paused': return { status: 'paused', durationMs: timer.durationMs, remainingMs: timer.remainingMs };
    case 'idle': return { status: 'idle', durationMs: timer.durationMs };
    case 'expired': return { status: 'expired', durationMs: timer.durationMs };
  }
}

export function copySettings(settings: GameSettings): GameSettings {
  return {
    maxTeams: settings.maxTeams, teamCapacity: settings.teamCapacity,
    scoring: {
      standard: { exact: settings.scoring.standard.exact, places: [settings.scoring.standard.places[0], settings.scoring.standard.places[1], settings.scoring.standard.places[2]] },
      showcase: { exact: settings.scoring.showcase.exact, places: [settings.scoring.showcase.places[0], settings.scoring.showcase.places[1], settings.scoring.showcase.places[2]] },
      higherLowerCorrect: settings.scoring.higherLowerCorrect,
    },
    timersSeconds: {
      single: settings.timersSeconds.single, cart: settings.timersSeconds.cart,
      higherLower: settings.timersSeconds.higherLower, showcase: settings.timersSeconds.showcase,
      tiebreaker: settings.timersSeconds.tiebreaker,
    },
    extendSeconds: settings.extendSeconds, reopenSeconds: settings.reopenSeconds, bidGraceMs: settings.bidGraceMs,
    prizes: [
      { place: 1, name: settings.prizes[0].name },
      { place: 2, name: settings.prizes[1].name },
      { place: 3, name: settings.prizes[2].name },
    ],
    audio: {
      muted: settings.audio.muted, volume: settings.audio.volume,
      ...(settings.audio.music !== undefined && { music: settings.audio.music }),
      ...(settings.audio.announcer !== undefined && { announcer: settings.audio.announcer }),
      ...(settings.audio.effects !== undefined && { effects: settings.audio.effects }),
      ...(settings.audio.musicVolume !== undefined && { musicVolume: settings.audio.musicVolume }),
      ...(settings.audio.announcerVolume !== undefined && { announcerVolume: settings.audio.announcerVolume }),
      ...(settings.audio.effectsVolume !== undefined && { effectsVolume: settings.audio.effectsVolume }),
    },
    publicBaseUrl: settings.publicBaseUrl,
  };
}

export function publicProduct(product: Product, mediaBaseUrl: string): PublicProduct {
  const filename = product.image ?? `${product.category}.svg`;
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(filename)) throw new Error('Product image must be a local filename');
  return {
    id: product.id, name: product.name, brand: product.brand, description: product.description,
    packageSize: product.packageSize, specs: product.specs.map(spec => spec), category: product.category,
    retailer: product.retailer, membershipPricing: product.membershipPricing,
    imageUrl: `${mediaBaseUrl.replace(/\/+$/, '')}/${encodeURIComponent(filename)}`,
  };
}

export function publicQuestion(question: ResolvedQuestion, mediaBaseUrl: string, presentedItems?: number): PublicQuestion {
  switch (question.type) {
    case 'single': case 'tiebreaker':
      return { id: question.id, type: question.type, product: publicProduct(question.product, mediaBaseUrl) };
    case 'higher_lower':
      return { id: question.id, type: question.type, product: publicProduct(question.product, mediaBaseUrl), proposedPriceCents: question.proposedPriceCents };
    case 'cart': case 'showcase':
      return {
        id: question.id, type: question.type, title: question.title, subtitle: question.subtitle,
        items: question.items.slice(0, presentedItems).map(item => ({ product: publicProduct(item.product, mediaBaseUrl), quantity: item.quantity })),
      };
  }
}

function hostProduct(product: Product): Product {
  return {
    id: product.id, name: product.name, brand: product.brand, model: product.model,
    description: product.description, packageSize: product.packageSize, specs: product.specs.map(spec => spec),
    priceCents: product.priceCents, retailer: product.retailer, sourceUrl: product.sourceUrl,
    verifiedOn: product.verifiedOn, membershipPricing: product.membershipPricing, priceNote: product.priceNote,
    needsRecheck: product.needsRecheck, image: product.image, imageCredit: product.imageCredit,
    category: product.category, difficulty: product.difficulty,
  };
}

// Overloads preserve the frozen lineup's per-round discriminants without casting an object.
export function hostQuestion(question: Extract<ResolvedQuestion, { type: 'single' }>): Extract<ResolvedQuestion, { type: 'single' }>;
export function hostQuestion(question: Extract<ResolvedQuestion, { type: 'cart' }>): Extract<ResolvedQuestion, { type: 'cart' }>;
export function hostQuestion(question: Extract<ResolvedQuestion, { type: 'higher_lower' }>): Extract<ResolvedQuestion, { type: 'higher_lower' }>;
export function hostQuestion(question: Extract<ResolvedQuestion, { type: 'showcase' }>): Extract<ResolvedQuestion, { type: 'showcase' }>;
export function hostQuestion(question: Extract<ResolvedQuestion, { type: 'tiebreaker' }>): Extract<ResolvedQuestion, { type: 'tiebreaker' }>;
export function hostQuestion(question: Exclude<ResolvedQuestion, { type: 'tiebreaker' }>): Exclude<ResolvedQuestion, { type: 'tiebreaker' }>;
export function hostQuestion(question: ResolvedQuestion): ResolvedQuestion;
export function hostQuestion(question: ResolvedQuestion): ResolvedQuestion {
  switch (question.type) {
    case 'single': case 'tiebreaker': return { id: question.id, type: question.type, product: hostProduct(question.product) };
    case 'higher_lower': return { id: question.id, type: question.type, product: hostProduct(question.product), proposedPriceCents: question.proposedPriceCents };
    case 'cart': case 'showcase': return {
      id: question.id, type: question.type, title: question.title, subtitle: question.subtitle,
      items: question.items.map(item => ({ product: hostProduct(item.product), quantity: item.quantity })),
    };
  }
}

export function hostLineup(lineup: ResolvedLineup): ResolvedLineup {
  return {
    bankGeneratedOn: lineup.bankGeneratedOn,
    rounds: [
      { id: 'round1', type: 'single', questions: lineup.rounds[0].questions.map(question => hostQuestion(question)) },
      { id: 'round2', type: 'cart', questions: lineup.rounds[1].questions.map(question => hostQuestion(question)) },
      { id: 'round3', type: 'higher_lower', questions: lineup.rounds[2].questions.map(question => hostQuestion(question)) },
      { id: 'round4', type: 'showcase', questions: lineup.rounds[3].questions.map(question => hostQuestion(question)) },
    ],
    backups: lineup.backups.map(question => hostQuestion(question)),
    tiebreakers: lineup.tiebreakers.map(question => hostQuestion(question)),
  };
}

export function copyResult(result: TeamQuestionResult): TeamQuestionResult {
  return { teamId: result.teamId, points: result.points, rank: result.rank, outcome: result.outcome, differenceCents: result.differenceCents };
}

export function copyLeaderboard(entry: LeaderboardEntry): LeaderboardEntry {
  return { teamId: entry.teamId, totalPoints: entry.totalPoints, rank: entry.rank };
}

export function copyTiebreak(result: TiebreakResult): TiebreakResult {
  return {
    id: result.id, questionId: result.questionId, attempt: result.attempt, scoreRevision: result.scoreRevision,
    place: result.place, teamIds: result.teamIds.map(id => id), completedAt: result.completedAt,
    entries: result.entries.map(entry => ({ teamId: entry.teamId, rank: entry.rank, differenceCents: entry.differenceCents })),
  };
}

export function copyAward(award: Award): Award {
  return { key: award.key, title: award.title, teamIds: award.teamIds.map(id => id), value: award.value, metric: award.metric };
}

function copyHighlight(highlight: BidHighlight): BidHighlight {
  return { teamId: highlight.teamId, questionId: highlight.questionId, productName: highlight.productName, amountCents: highlight.amountCents };
}

export function copyStats(stats: GameStats): GameStats {
  return {
    questionsPlayed: stats.questionsPlayed, bidsPlaced: stats.bidsPlaced, exactBids: stats.exactBids, overbids: stats.overbids,
    closestBids: stats.closestBids.map(copyHighlight), biggestOverbids: stats.biggestOverbids.map(copyHighlight),
    higherLower: { correct: stats.higherLower.correct, submitted: stats.higherLower.submitted, possible: stats.higherLower.possible, accuracy: stats.higherLower.accuracy },
  };
}
