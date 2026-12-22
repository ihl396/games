import type { QuestionType } from './content';
import type { DisplayView, PublicQuestion } from './views';

const small = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen',
];
const tens = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const scales = [
  [1e12, 'trillion'], [1e9, 'billion'], [1e6, 'million'], [1e3, 'thousand'], [100, 'hundred'],
] as const;

function words(n: number): string {
  if (n < 20) return small[n]!;
  if (n < 100) return tens[Math.floor(n / 10)]! + (n % 10 ? '-' + words(n % 10) : '');
  const [size, unit] = scales.find(([size]) => n >= size)!;
  return words(Math.floor(n / size)) + ' ' + unit + (n % size ? ' ' + words(n % size) : '');
}

function money(cents: number): string {
  const whole = Math.floor(cents / 100);
  const change = cents % 100;
  return [
    whole || !change ? words(whole) + (whole === 1 ? ' dollar' : ' dollars') : '',
    change ? words(change) + (change === 1 ? ' cent' : ' cents') : '',
  ].filter(Boolean).join(' and ');
}

function spokenTeam(name: string): string {
  return name.normalize('NFKC')
    .replace(/[&+]/g, ' and ')
    .replace(/\p{Variation_Selector}/gu, '')
    .replace(/[^\p{L}\p{M}\d'’]+/gu, ' ')
    .replace(/(\p{Ll})(?=\p{Lu})/gu, '$1 ')
    .replace(/(\p{Lu})(?=\p{Lu}\p{Ll})/gu, '$1 ')
    .replace(/\d+/g, digits => {
      const number = digits.length > 3 || digits.startsWith('0')
        ? [...digits].map(d => words(Number(d))).join(' ') : words(Number(digits));
      return ' ' + number + ' ';
    })
    .replace(/\b[A-Z]{2,4}\b/g, token => /^(ELF|HO|ICE|SNOW|TEAM|THE|YULE)$/.test(token) ? token.toLowerCase() : [...token].join(' '))
    .replace(/\bSleighers\b/gi, 'Slayers').replace(/\bFa La La\b/gi, 'Fah Lah Lah')
    .replace(/\s+/g, ' ').trim() || 'our mystery team';
}

function productName(title: string): string {
  const name = title.split(/\s+[–—]\s+/, 1)[0]!
    .replace(/\b(?:[A-Z]{1,4}\d+[A-Z\d]*(?:-Series)?|\d{2,}|HE|SmartBlend)\b/g, '')
    .replace(/\bLe Creuset\b/gi, 'Luh Kroo Zay').replace(/\bsimplehuman\b/gi, 'Simple Human')
    .replace(/\bKitchenAid\b/gi, 'Kitchen Aid').replace(/\bYETI\b/g, 'Yeti')
    .replace(/\bTCL\b/g, 'T C L').replace(/\bQLED\b/g, 'Q L E D').replace(/\bPlufl\b/g, 'Pluffle')
    .replace(/[&+]/g, ' and ').trim().split(/\s+/);
  return (name.length > 9 ? [...name.slice(0, 2), ...name.slice(-5)] : name).join(' ') || 'a mystery prize';
}

export function presentLine(question: PublicQuestion, step = 0): string {
  if ('items' in question) {
    if (question.type === 'cart') return `Let's price the cart! ${question.title}!`;
    const item = question.items[step];
    if (!item) return `One bid for it all! ${question.title}!`;
    const lead = ['First up', 'Next', 'And now', "There's more"][step] ?? 'Plus';
    return `${lead}, ${productName(item.product.name)}!`;
  }
  const item = productName(question.product.name);
  if (question.type === 'higher_lower') return `${item}! Higher or lower?`;
  if (question.type === 'tiebreaker') return `To break the tie, ${item}!`;
  // Stable across reconnects and when pre-rendering a clip for the same item.
  const leads = ['Up for bids', 'Take a look', 'How about this', 'On the block'];
  const lead = leads[(item.charCodeAt(0) + item.length) % leads.length];
  return `${lead}, ${item}!`;
}

export function priceLine(type: QuestionType, cents: number, direction: 'higher' | 'lower' | null = null): string {
  const amount = money(cents);
  if (type === 'higher_lower' && direction) return `It's ${direction}! ${amount}!`;
  if (type === 'cart') return `Your cart comes to ${amount}!`;
  if (type === 'showcase') return `The showcase is worth ${amount}!`;
  return `The actual price is ${amount}!`;
}

const teamList = new Intl.ListFormat('en-US');
function namesForSpeech(names: string[]): string {
  return teamList.format(names.map(spokenTeam));
}

export function winnerLine(names: string[], type: QuestionType): string {
  if (!names.length) return type === 'higher_lower' ? 'Nobody got that one!' : 'No winning bid this time.';
  const winners = namesForSpeech(names);
  if (type === 'higher_lower') return `You got it, ${winners}!`;
  if (type === 'tiebreaker') return names.length > 1 ? `Still tied! ${winners}!` : `The tiebreaker goes to ${winners}!`;
  if (names.length > 1) return `It's a tie! ${winners}!`;
  if (type === 'cart') return `Best bid on the cart, ${winners}!`;
  if (type === 'showcase') return `The showcase goes to ${winners}!`;
  return `This round goes to ${winners}!`;
}

export function podiumLine(names: string[], place: 1 | 2 | 3): string {
  const winners = namesForSpeech(names);
  if (place === 1) return `Give it up for our champions, ${winners}!`;
  return `In ${place === 2 ? 'second' : 'third'} place, ${winners}!`;
}

/** Speak only what has been revealed on the public display. */
export function dialogue(view: DisplayView): string | null {
  const teamNames = (entries: { teamId: string }[]) => entries.map(({ teamId }) =>
    view.teams.find(team => team.id === teamId)?.name ?? 'our mystery team');
  if (view.phase === 'final') {
    const step = view.final?.step;
    const place = step === 'first' ? 1 : step === 'second' ? 2 : step === 'third' ? 3 : null;
    if (!place) return null;
    const names = teamNames(view.leaderboard.filter(entry => entry.rank === place));
    return names.length ? podiumLine(names, place) : null;
  }

  const active = view.activeQuestion;
  if (view.phase !== 'question' || !active) return null;
  if (active.stage === 'presenting') return presentLine(active.question, active.presentationStep);
  if (active.stage === 'price_reveal' && active.revealedPrices.totalRevealed) {
    return priceLine(active.type, active.revealedPrices.actualTotalCents, active.revealedPrices.higherLowerAnswer);
  }
  if (active.stage !== 'results') return null;
  if (active.type === 'tiebreaker') {
    const result = view.tiebreakResults.find(r => r.questionId === active.id && r.attempt === active.attempt);
    if (!result) return null;
    return winnerLine(teamNames(result.entries.filter(e => e.rank === 1 && e.differenceCents !== null)), active.type);
  }
  const winners = active.results.filter(r => active.type === 'higher_lower'
    ? r.outcome === 'correct'
    : r.rank === 1 && (r.outcome === 'qualifying' || r.outcome === 'exact'));
  return winnerLine(teamNames(winners), active.type);
}
