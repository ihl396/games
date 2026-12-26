import { LIMITS } from '../shared/src/index';
import type { BidValue, PlayerView, ProductCategory, PublicProduct, PublicQuestion } from '../shared/src/index';

const TYPICAL_CENTS: Record<ProductCategory, number> = {
  household: 2200, grocery: 1200, christmas_decor: 4000, kitchen_appliance: 12500,
  electronics: 18000, luxury_home: 45000, novelty: 1800, surprisingly_expensive: 35000,
  pet: 2500, personal_care: 2200, party_supplies: 1600,
  cars: 3_500_000, golf: 6000, clothing: 4000,
};

/** Independent keyed draws keep network event order and random server IDs out of decisions. */
export function draw(seed: number, ...keys: (string | number)[]): number {
  let hash = seed >>> 0;
  for (const character of keys.join('|')) {
    hash = Math.imul(hash ^ character.charCodeAt(0), 16777619) >>> 0;
  }
  hash ^= hash >>> 16; hash = Math.imul(hash, 0x7feb352d);
  hash ^= hash >>> 15; hash = Math.imul(hash, 0x846ca68b);
  return ((hash ^ (hash >>> 16)) >>> 0) / 4294967296;
}

export class PriceMemory {
  private products = new Map<string, number>();
  private categories = new Map<ProductCategory, number[]>();
  observe(view: PlayerView): void {
    const active = view.activeQuestion;
    if (!active || !('revealedPrices' in active)) return;
    const products = 'items' in active.question ? active.question.items.map(item => item.product) : [active.question.product];
    for (const item of active.revealedPrices.items) {
      if (this.products.has(item.productId)) continue;
      const product = products.find(product => product.id === item.productId);
      if (!product) continue;
      this.products.set(product.id, item.unitPriceCents);
      const prices = this.categories.get(product.category) ?? [];
      prices.push(item.unitPriceCents);
      this.categories.set(product.category, prices.slice(-8));
    }
  }
  estimate(product: PublicProduct): number {
    const known = this.products.get(product.id);
    if (known !== undefined) return known;
    const prices = this.categories.get(product.category);
    const prior = TYPICAL_CENTS[product.category];
    return prices?.length ? 0.2 * prior + 0.8 * prices.reduce((sum, price) => sum + price, 0) / prices.length : prior;
  }
}

export interface BidPlan { value: BidValue; suggestionFraction: number; bidFraction: number; missesDeadline: boolean }
export function planBid(seed: number, ordinal: number, question: PublicQuestion, attempt: number, memory: PriceMemory, previous?: BidValue): BidPlan {
  const random = (label: string) => draw(seed, ordinal, question.id, attempt, label);
  let estimate = 'items' in question
    ? question.items.reduce((total, item) => total + memory.estimate(item.product) * item.quantity, 0)
    : memory.estimate(question.product);
  // A broad log-scale guess plus a stable personal bias: no prices, model IDs or bank lookup.
  const bias = Math.exp((draw(seed, ordinal, 'shopping-confidence') - 0.5) * 0.55);
  const noise = Math.exp((random('estimate') - 0.5) * 1.65);
  estimate *= bias * noise;
  let value: BidValue;
  if (question.type === 'higher_lower') {
    const confidence = Math.min(0.85, Math.max(0.15, 0.5 + Math.log(estimate / question.proposedPriceCents) * 0.35));
    value = { kind: 'choice', choice: random('choice') < confidence ? 'higher' : 'lower' };
  } else {
    // Attempt two publicly means every submitted guess was too high. Retreat from our own guess.
    if (attempt === 2 && previous?.kind === 'price') estimate = previous.amountCents * (0.48 + random('rebid') * 0.36);
    const unit = estimate > 10_000 ? 100 : 25;
    const ending = random('retail-ending') < 0.25 ? 1 : 0;
    value = { kind: 'price', amountCents: Math.min(LIMITS.maxBidCents, Math.max(1, Math.round(estimate / unit) * unit - ending)) };
  }
  return {
    value, suggestionFraction: 0.12 + random('suggest-delay') * 0.26,
    bidFraction: 0.56 + random('bid-delay') * 0.25,
    // A seeded 5.5% of ordinary attempts deliberately abstain; tiebreakers always receive a bid.
    missesDeadline: question.type !== 'tiebreaker' && random('miss') < 0.055,
  };
}

const ADJECTIVES = ['Jolly', 'Merry', 'Snowy', 'Frosty', 'Sparkly', 'Cozy', 'Jingling', 'Festive', 'Twinkly', 'Golden'];
const CHARACTERS = ['Elf', 'Reindeer', 'Penguin', 'Snowman', 'Gingerbread', 'Nutcracker', 'Robin', 'Star'];
export function botName(ordinal: number): string {
  const label = `${ADJECTIVES[(ordinal - 1) % ADJECTIVES.length]} ${CHARACTERS[Math.floor((ordinal - 1) / ADJECTIVES.length) % CHARACTERS.length]}`;
  const suffix = ` ${ordinal}`;
  return `${label.slice(0, 20 - suffix.length)}${suffix}`;
}
