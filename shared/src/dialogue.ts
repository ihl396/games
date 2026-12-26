import type { BidValue } from './commands';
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

function spokenTeam(name: string, expandDigits = true): string {
  return name.normalize('NFKC')
    .replace(/[&+]/g, ' and ')
    .replace(/\p{Variation_Selector}/gu, '')
    .replace(/[^\p{L}\p{M}\d'’]+/gu, ' ')
    .replace(/(\p{Ll})(?=\p{Lu})/gu, '$1 ')
    .replace(/(\p{Lu})(?=\p{Lu}\p{Ll})/gu, '$1 ')
    .replace(/\d+/g, digits => {
      if (!expandDigits) return ' ' + digits + ' ';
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
    .replace(/\bMazda3 Sedan 2\.5 S\b/g, 'Mazda three sedan, two point five S')
    .replace(/\bMX-5\b/g, 'M X five').replace(/\bCX-90 3\.3\b/g, 'C X ninety, three point three')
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
function namesForSpeech(names: string[], compact = false): string {
  const spoken = teamList.format(names.map(name => spokenTeam(name)));
  // Leave room for the bid in a long tie. Let the voice read digits directly.
  return compact && spoken.length > 200 ? teamList.format(names.map(name => spokenTeam(name, false))) : spoken;
}

/** Each optional bid belongs to the name at the same index. */
export function winnerLine(names: string[], type: QuestionType, bids?: readonly (BidValue | undefined)[]): string {
  if (!names.length) return type === 'higher_lower' ? 'Nobody got that one!' : 'No winning bid this time.';
  const winners = namesForSpeech(names, !!bids);
  if (type === 'higher_lower') {
    const answer = bids?.find(bid => bid?.kind === 'choice');
    return answer ? `${winners} picked ${answer.choice} and nailed it!` : `You got it, ${winners}!`;
  }
  const amounts = bids?.map(bid => bid?.kind === 'price' ? bid.amountCents : undefined);
  const first = amounts?.[0];
  if (names.length > 1) {
    const intro = type === 'tiebreaker' ? 'Still tied!' : "It's a tie!";
    if (!amounts || amounts.every(amount => amount === undefined)) return `${intro} ${winners}!`;
    if (first !== undefined && amounts.length === names.length && amounts.every(amount => amount === first)) {
      return `${intro} ${winners} each bid ${money(first)}!`;
    }

    // A tiebreak can have equally close bids on opposite sides of the price.
    const groups = new Map<number, string[]>();
    let missing = false;
    names.forEach((name, i) => {
      const cents = amounts[i];
      if (cents !== undefined) groups.set(cents, [...(groups.get(cents) ?? []), name]);
      else missing = true;
    });
    const calls = Array.from(groups, ([cents, group]) => `${namesForSpeech(group, true)} bid ${money(cents)}!`);
    return [intro, ...(missing ? [`${winners}!`] : []), ...calls].join(' ');
  }
  if (first !== undefined) {
    const prize = type === 'tiebreaker' ? ' the tiebreaker' : type === 'showcase' ? ' the showcase' : '';
    return `${winners} won${prize} with a bid of ${money(first)}!`;
  }
  if (type === 'tiebreaker') return `The tiebreaker goes to ${winners}!`;
  if (type === 'cart') return `Best bid on the cart, ${winners}!`;
  if (type === 'showcase') return `The showcase goes to ${winners}!`;
  return `This round goes to ${winners}!`;
}

export function podiumLine(names: string[], place: 1 | 2 | 3, points?: number): string {
  const winners = namesForSpeech(names, points !== undefined);
  if (place === 1 && points !== undefined) {
    const total = (points < 0 ? 'minus ' : '') + words(Math.abs(points));
    return `With ${total} ${Math.abs(points) === 1 ? 'point' : 'points'}, give it up for our champions, ${winners}!`;
  }
  if (place === 1) return `Give it up for our champions, ${winners}!`;
  return `In ${place === 2 ? 'second' : 'third'} place, ${winners}!`;
}

function resultLine(view: DisplayView, includeDetails: boolean): string | null {
  const teamNames = (entries: { teamId: string }[]) => entries.map(({ teamId }) =>
    view.teams.find(team => team.id === teamId)?.name ?? 'our mystery team');
  if (view.phase === 'final') {
    const step = view.final?.step;
    const place = step === 'first' ? 1 : step === 'second' ? 2 : step === 'third' ? 3 : null;
    if (!place) return null;
    const placed = view.leaderboard.filter(entry => entry.rank === place);
    const points = place === 1 && includeDetails ? placed[0]?.totalPoints : undefined;
    return placed.length ? podiumLine(teamNames(placed), place, points) : null;
  }

  const active = view.activeQuestion;
  if (view.phase !== 'question' || active?.stage !== 'results') return null;
  let winners: { teamId: string }[];
  if (active.type === 'tiebreaker') {
    const result = view.tiebreakResults.find(r => r.questionId === active.id && r.attempt === active.attempt);
    if (!result) return null;
    winners = result.entries.filter(e => e.rank === 1 && e.differenceCents !== null);
  } else {
    winners = active.results.filter(r => active.type === 'higher_lower'
      ? r.outcome === 'correct'
      : r.rank === 1 && (r.outcome === 'qualifying' || r.outcome === 'exact'));
  }
  const bids = includeDetails ? winners.map(({ teamId }) => active.answers.find(a => a.teamId === teamId)?.value) : undefined;
  return winnerLine(teamNames(winners), active.type, bids);
}

/** Exact name-only lines available as prerecorded fallbacks when live speech is unavailable. */
export function recordedResult(view: DisplayView): string | null {
  return resultLine(view, false);
}

/** Speak only what has been revealed on the public display. */
export function dialogue(view: DisplayView): string | null {
  const active = view.activeQuestion;
  if (view.phase === 'question' && active?.stage === 'presenting') return presentLine(active.question, active.presentationStep);
  if (view.phase === 'question' && active?.stage === 'price_reveal' && active.revealedPrices.totalRevealed) {
    return priceLine(active.type, active.revealedPrices.actualTotalCents, active.revealedPrices.higherLowerAnswer);
  }
  return resultLine(view, true);
}
