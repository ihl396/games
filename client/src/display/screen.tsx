import { Maximize, Volume2 } from 'lucide-react';
import { itemCount } from '../../../shared/src/itemCount';
import { useEffect, useState, type ReactNode } from 'react';
import type { AppError, Award, DisplayView, LeaderboardEntry, PublicActiveQuestion, PublicTeam } from '../../../shared/src';
import {
  Button, Card, Confetti, ConnectionBanner, Countdown, Marquee, Ornament, PriceDisplay,
  QRCode, ScoreCounter, ShowTheme, Snowfall, TeamBadge, WrappedPresent, formatCents, useAnimatedNumber,
  type ConnectionStatus, type CountdownValue,
} from '../core';
import { useDisplayBrowser } from './browser';
import { ProductFeature, ProductGrid, RETAIL_RULE } from './products';
import './display.css';
import { Winners } from './winners';

export interface DisplayScreenProps {
  view: DisplayView | null;
  status: ConnectionStatus;
  countdown: CountdownValue;
  roomCode?: string;
  reason?: AppError | null;
  previousLeaderboard?: LeaderboardEntry[] | null;
  soundReady?: boolean;
  onEnableSound?: () => Promise<boolean>;
  reducedMotion?: boolean;
  /** A catalogue can hold a particular card. Live awards cycle locally within the host's awards step. */
  awardIndex?: number;
  statIndex?: number;
  podiumPage?: number;
}

const ordinal = (place: number) => `${place}${place === 1 ? 'st' : place === 2 ? 'nd' : place === 3 ? 'rd' : 'th'}`;
const teamMembers = (view: DisplayView, team: PublicTeam) => team.memberIds.flatMap(id => {
  const player = view.players.find(member => member.id === id);
  return player ? [player.name] : [];
});

function Title({ eyebrow, children, detail }: { eyebrow?: ReactNode; children: ReactNode; detail?: ReactNode }) {
  return <header className="tv-title-block">{eyebrow && <p className="tv-kicker">{eyebrow}</p>}<h1>{children}</h1>{detail && <p>{detail}</p>}</header>;
}

/** A compact horizontal price readout; number animation and money formatting remain in the kit. */
function InlinePrice({ cents, label }: { cents: number; label: string }) {
  const shown = useAnimatedNumber(cents);
  return <div className="tv-inline-price"><span>{label}</span><strong aria-label={formatCents(cents)}>{formatCents(shown)}</strong></div>;
}

function Lobby({ view }: { view: DisplayView }) {
  return <div className={`tv-lobby ${view.teams.length > 6 ? 'tv-lobby-many' : ''}`}>
    <div className="tv-welcome">
      <div><p className="tv-kicker">Game night</p><h1>The Price Is Right<span>Christmas Edition</span></h1></div>
      <div className="tv-join"><QRCode value={view.joinUrl} size={480}/><div><p>Join the party</p><strong className="tv-room-code">{view.roomCode}</strong><p className="tv-join-url">{view.joinUrl}</p></div></div>
    </div>
    <div className="tv-lobby-roster">
      <div className="tv-section-label"><span>{view.teams.length ? 'Teams' : 'Your podium is waiting'}</span><span>{view.players.length} guests · {view.registrationOpen ? 'Joining open' : 'Joining closed'}</span></div>
      {view.teams.length ? <div className="tv-roster-grid">{view.teams.map(team => <Card key={team.id} className="tv-roster-card"><TeamBadge team={team} compact/>
        <ul className="tv-member-list">{teamMembers(view, team).map((name, index) => <li key={index}>{name}</li>)}</ul>
        {!team.memberIds.length && <p>Be the first to join!</p>}
      </Card>)}</div> : <div className="tv-empty-roster"><WrappedPresent/><p>Scan the code, gather your team,<br/>and get ready for a little Christmas competition.</p></div>}
    </div>
    <div className="tv-prizes" aria-label="Tonight’s prizes">{view.settings.prizes.map(prize => <div key={prize.place}><span>{ordinal(prize.place)} prize</span><strong>{prize.name}</strong></div>)}</div>
  </div>;
}

function RoundIntro({ view }: { view: DisplayView }) {
  const scoring = view.round?.id === 'round4' ? view.settings.scoring.showcase : view.settings.scoring.standard;
  const explanation = view.round?.id === 'round3'
    ? `Higher or lower? Each correct answer earns ${view.settings.scoring.higherLowerCorrect} points.`
    : `Closest without going over: ${scoring.places.join(' / ')} points. An exact bid earns ${scoring.exact}!`;
  return <section className="tv-center tv-round-intro"><p className="tv-kicker">Round {view.round?.number}</p><Marquee><h1>{view.round?.name ?? 'Let’s play!'}</h1></Marquee><p className="tv-round-rule">{explanation}</p><p>{RETAIL_RULE}</p></section>;
}

function inferredTiebreakPlace(leaderboard: LeaderboardEntry[], eligibleTeamIds: string[]): number | null {
  const eligible = new Set(eligibleTeamIds);
  const entries = leaderboard.filter(entry => eligible.has(entry.teamId));
  const rank = entries[0]?.rank;
  // The public view omits the host's requested place. Use the eligible group's
  // shared competition rank, including any ordering from earlier tiebreaks.
  // A group can span prize places, so this does not infer which slot the host chose.
  return eligible.size >= 2 && entries.length === eligible.size && rank !== undefined && [1, 2, 3].includes(rank) && entries.every(entry => entry.rank === rank) ? rank : null;
}

function TiebreakContext({ view, active }: { view: DisplayView; active: PublicActiveQuestion }) {
  if (active.type !== 'tiebreaker') return null;
  const result = view.tiebreakResults.find(result => result.questionId === active.id);
  const tiedPlace = inferredTiebreakPlace(view.leaderboard, active.eligibleTeamIds);
  const place = result ? `For ${ordinal(result.place)} place` : tiedPlace !== null ? `Tied for ${ordinal(tiedPlace)} place` : 'A prize place is at stake';
  return <div className="tv-tiebreak-context"><strong>{place}</strong><span>{view.teams.filter(team => active.eligibleTeamIds.includes(team.id)).map(team => team.name).join(' · ')}</span><span>Closest wins. Going over is fine. No points change.</span></div>;
}

function answerFeedback(active: PublicActiveQuestion, teamId: string) {
  if (!('answers' in active)) return null;
  const result = active.stage === 'results' ? active.results.find(entry => entry.teamId === teamId) : null;
  if (result && active.type !== 'tiebreaker') return ({ exact: 'EXACT! Jackpot!', over: 'BUSTED · over', correct: 'Correct!', incorrect: 'Not this time', qualifying: 'Under the price', missing: 'No bid' })[result.outcome];
  if (!('revealedPrices' in active) || !active.revealedPrices.totalRevealed) return null;
  const bid = active.answers.find(answer => answer.teamId === teamId)?.value;
  if (!bid) return 'No bid';
  if (bid.kind === 'choice') return bid.choice === active.revealedPrices.higherLowerAnswer ? 'Correct!' : 'Not this time';
  const delta = bid.amountCents - active.revealedPrices.actualTotalCents;
  if (delta === 0) return 'EXACT!';
  if (active.type === 'tiebreaker') return `${formatCents(Math.abs(delta))} away`;
  return delta > 0 ? 'BUSTED · over' : 'Under the price';
}

function TeamPodiums({ view, active, large = false }: { view: DisplayView; active: PublicActiveQuestion; large?: boolean }) {
  const teams = view.teams.filter(team => active.eligibleTeamIds.includes(team.id));
  return <div className={`tv-bid-podiums ${large ? 'tv-bid-podiums-large' : ''}`} data-count={teams.length}>
    {teams.map(team => {
      const answer = 'answers' in active ? active.answers.find(answer => answer.teamId === team.id)?.value : null;
      const locked = 'lockedTeamIds' in active && active.lockedTeamIds.includes(team.id);
      const feedback = answerFeedback(active, team.id);
      const result = active.stage === 'results' ? active.results.find(result => result.teamId === team.id) : null;
      const tie = active.stage === 'results' && active.type === 'tiebreaker' ? view.tiebreakResults.find(result => result.questionId === active.id)?.entries.find(entry => entry.teamId === team.id) : null;
      return <section className="tv-bid-podium" key={team.id} data-outcome={feedback?.startsWith('BUSTED') ? 'over' : feedback?.startsWith('EXACT') ? 'exact' : undefined} aria-label={team.name}>
        <TeamBadge team={team} compact/>
        <div className="tv-bid-value" data-long={answer?.kind === 'price' && formatCents(answer.amountCents).length > 9} key={`${active.attempt}:${answer ? JSON.stringify(answer) : locked}`}>
          {'answers' in active ? answer ? answer.kind === 'price' ? formatCents(answer.amountCents) : answer.choice === 'higher' ? '↑ Higher' : '↓ Lower' : 'No bid' : locked ? '✓ Locked in' : active.stage === 'closed' ? 'No bid' : 'Thinking…'}
        </div>
        {feedback && <p className="tv-bid-feedback">{feedback}</p>}
        {result && <div className="tv-points-earned"><ScoreCounter points={result.points} label="earned"/></div>}
        {tie && <p>{ordinal(tie.rank)} in this tiebreak</p>}
      </section>;
    })}
  </div>;
}

function TeamStatusRail({ view, active }: { view: DisplayView; active: Extract<PublicActiveQuestion, { stage: 'bidding' | 'closed' }> }) {
  return <div className="tv-status-rail" data-count={active.eligibleTeamIds.length} aria-label="Team bid status">{view.teams.filter(team => active.eligibleTeamIds.includes(team.id)).map(team => {
    const locked = active.lockedTeamIds.includes(team.id);
    return <section key={team.id} className="tv-team-status" data-locked={locked}><strong>{team.name}</strong><span key={String(locked)}>{locked ? '✓ Locked in' : 'Thinking…'}</span></section>;
  })}</div>;
}

function PriceReveal({ active }: { active: Extract<PublicActiveQuestion, { stage: 'price_reveal' | 'results' }> }) {
  const prices = active.revealedPrices;
  const multiple = 'items' in active.question;
  const subtotal = prices.items.reduce((sum, item) => sum + item.subtotalCents, 0);
  if ('items' in active.question && prices.totalRevealed) return <div className="tv-package-payoff">
    <p className="tv-kicker">{active.question.title}</p>
    <div className="tv-price-payoff" data-long={formatCents(prices.actualTotalCents).length > 9}><div className="tv-price-box"><PriceDisplay cents={prices.actualTotalCents} label="Total regular retail price"/></div></div>
    <p>{itemCount(active.question.items)}</p>
  </div>;
  return <div className={`tv-reveal ${multiple ? 'tv-reveal-package' : 'tv-reveal-single'}`}>
    {multiple ? <>
      <div className="tv-total-line"><p>{prices.items.length} of {'items' in active.question ? active.question.items.length : 0} prices revealed</p>
        <InlinePrice cents={subtotal} label="Running subtotal"/></div>
      <ProductGrid active={active} compact/>
    </> : <>
      {'product' in active.question && <div className="tv-reveal-product"><ProductFeature product={active.question.product} compact/></div>}
      <div className="tv-price-payoff" data-long={prices.totalRevealed && formatCents(prices.actualTotalCents).length > 9} key={prices.totalRevealed ? 'revealed' : 'sealed'}><div className="tv-price-box"><PriceDisplay cents={prices.totalRevealed ? prices.actualTotalCents : null} label="Regular retail price"/></div>
        {active.question.type === 'higher_lower' && prices.totalRevealed && <p className="tv-answer-payoff">{prices.higherLowerAnswer === 'higher' ? '↑ Higher' : '↓ Lower'} than {formatCents(active.question.proposedPriceCents)}</p>}
      </div>
    </>}
  </div>;
}

function Question({ view, countdown }: { view: DisplayView; countdown: CountdownValue }) {
  const active = view.activeQuestion;
  if (!active) return <section className="tv-center"><Title>Getting the next question ready…</Title></section>;
  const tie = active.type === 'tiebreaker';
  const eyebrow = tie ? 'The prize-place tiebreak' : `${view.round?.name ?? 'Tonight’s game'} · Question ${active.questionNumber} of ${active.questionCount}`;
  if (active.stage === 'preview') return <section className="tv-center tv-preview"><p className="tv-kicker">{eyebrow}</p><WrappedPresent/><h1>Up next…</h1><TiebreakContext view={view} active={active}/></section>;
  const multiple = 'items' in active.question;
  const singleShowcaseItem = active.question.type === 'showcase' && active.stage === 'presenting' && active.presentationStep < active.question.items.length;
  const questionTitle = 'items' in active.question ? active.question.title : 'Take a good look';
  const title = active.stage === 'presenting' ? questionTitle : active.stage === 'bidding' ? active.attempt === 2 ? 'One more chance!' : 'Make your best guess' : active.stage === 'closed' ? 'Bids are in.' : active.stage === 'bids_revealed' ? 'Let’s see those guesses!' : active.stage === 'results' ? tie ? 'The tiebreak result' : 'Points on the board!' : 'The moment of truth';
  const timer = active.stage === 'bidding' ? <div className="tv-timer"><Countdown value={countdown}/><p>{countdown.paused ? 'Take a breath. The clock is paused.' : countdown.seconds === 0 ? 'Time’s up!' : countdown.urgent ? 'Final five! Lock it in!' : 'Captains, lock in!'}</p></div> : null;
  const exact = 'revealedPrices' in active && active.revealedPrices.totalRevealed && active.answers.some(answer => answerFeedback(active, answer.teamId)?.startsWith('EXACT'));
  return <section className={`tv-question tv-question-${active.stage} ${multiple ? 'tv-question-package' : ''}`} data-type={active.type} data-item-count={'items' in active.question ? singleShowcaseItem ? 1 : active.question.items.length : undefined}>
    <div className="tv-question-intro">
      <div className="tv-question-heading"><div className="tv-heading-copy"><Title eyebrow={eyebrow}>{title}</Title>
        {active.stage === 'bidding' && active.question.type === 'higher_lower' && <div className="tv-proposed"><span>Higher or lower?</span><InlinePrice cents={active.question.proposedPriceCents} label="Proposed price"/></div>}</div>
        {active.attempt === 2 && <span className="tv-attempt">Second attempt</span>}
        {!multiple && timer}
      </div>
      {active.stage === 'presenting' && 'items' in active.question && <p className="tv-package-subtitle">{active.question.subtitle}{active.type === 'showcase' && active.presentationStep >= active.question.items.length && ' The whole package — one bid.'}</p>}
    </div>
    <TiebreakContext view={view} active={active}/>
    {(active.stage === 'presenting' || active.stage === 'bidding') && <>
      {active.stage === 'presenting' && active.question.type === 'higher_lower' && <div className="tv-proposed"><span>Higher or lower?</span><InlinePrice cents={active.question.proposedPriceCents} label="Proposed price"/></div>}
      {active.stage === 'bidding' && multiple ? <div className="tv-package-bidding"><div className="tv-products"><ProductGrid active={active} compact/></div><aside className="tv-bidding-sidebar">{timer}<TeamStatusRail view={view} active={active}/></aside></div> : <>
        <div className="tv-products"><ProductGrid active={active} compact={active.stage === 'bidding'}/></div>
        {active.stage === 'bidding' && <TeamPodiums view={view} active={active}/>}
      </>}
    </>}
    {active.stage === 'closed' && <><div className="tv-closed-message"><h2>Who’s closest?</h2></div><TeamPodiums view={view} active={active} large/></>}
    {active.stage === 'bids_revealed' && <>
      {active.allOver && <div className="tv-all-over" role="status"><h2>{active.attempt === 1 ? 'Everybody overbid — bid again!' : 'Everybody overbid — what a price!'}</h2><p>{active.attempt === 1 ? 'The host can give everyone a second chance.' : 'No points this time. The reveal is coming.'}</p></div>}
      <TeamPodiums view={view} active={active} large/>
      {!active.allOver && <p className="tv-suspense-line">The guesses are out. The price is still under wraps.</p>}
    </>}
    {active.stage === 'price_reveal' && <><PriceReveal active={active}/>{active.revealedPrices.totalRevealed && <TeamPodiums view={view} active={active}/>}</>}
    {active.stage === 'results' && <>
      <div className="tv-results-price"><InlinePrice cents={active.revealedPrices.actualTotalCents} label="Regular retail price"/><p>{'items' in active.question ? active.question.title : `${active.question.product.name} · ${active.question.product.retailer}`}</p></div>
      <TeamPodiums view={view} active={active} large/>
      {tie && <p className="tv-suspense-line">{view.tiebreakResults.find(result => result.questionId === active.id)?.entries.some((entry, _, entries) => entries.some(other => other.teamId !== entry.teamId && other.rank === entry.rank)) ? 'Still tied? The host can bring out another mystery product.' : 'A place decided. Your points stay the same.'}</p>}
    </>}
    {exact && <Confetti burstKey={`${active.id}:${active.attempt}:exact`}/>}
  </section>;
}

function LeaderboardScore({ points, from }: { points: number; from: number }) {
  const [target, setTarget] = useState(from);
  useEffect(() => setTarget(points), [points]);
  return <ScoreCounter points={target}/>;
}

function Standings({ view, previous, compact = false }: { view: DisplayView; previous?: LeaderboardEntry[] | null; compact?: boolean }) {
  return <ol className={`tv-standings ${compact ? 'tv-standings-compact' : ''}`} data-count={view.leaderboard.length} data-movement={!!previous}>
    {view.leaderboard.map(entry => {
      const team = view.teams.find(team => team.id === entry.teamId);
      if (!team) return null;
      const old = previous?.find(old => old.teamId === entry.teamId);
      const movement = old ? old.rank - entry.rank : null;
      const shared = view.leaderboard.filter(other => other.rank === entry.rank).length > 1;
      return <li key={team.id}><span className="tv-rank" aria-label={`${shared ? 'Shared ' : ''}${ordinal(entry.rank)} place`}>{shared ? '=' : ''}{entry.rank}</span><TeamBadge team={team} compact/>
        <LeaderboardScore points={entry.totalPoints} from={old?.totalPoints ?? entry.totalPoints}/>{movement !== null && <span className="tv-movement">{movement > 0 ? `↑ Up ${movement}` : movement < 0 ? `↓ Down ${-movement}` : '— Held'}</span>}
      </li>;
    })}
  </ol>;
}

function Stats({ view, selected }: { view: DisplayView; selected?: number }) {
  const stats = view.final?.stats;
  const [current, setCurrent] = useState(0);
  const highlights = stats ? [
    ...stats.closestBids.map(bid => ({ ...bid, title: 'Closest bid of the night', suffix: 'away' })),
    ...stats.biggestOverbids.map(bid => ({ ...bid, title: 'Biggest overbid', suffix: 'over' })),
  ] : [];
  useEffect(() => {
    if (selected !== undefined || highlights.length < 2) return;
    const interval = setInterval(() => setCurrent(index => (index + 1) % highlights.length), 9000);
    return () => clearInterval(interval);
  }, [selected, highlights.length]);
  if (!stats) return null;
  const index = (selected ?? current) % highlights.length;
  const highlight = highlights[index];
  return <aside className="tv-stats"><h2>A night to remember</h2><dl className="tv-stat-numbers">
    {[['Questions played', stats.questionsPlayed], ['Bids placed', stats.bidsPlaced], ['Exact bids', stats.exactBids], ['Overbids', stats.overbids]].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    <div><dt>Higher / lower accuracy</dt><dd>{stats.higherLower.accuracy === null ? 'No guesses' : `${Math.round(stats.higherLower.accuracy * 100)}%`}</dd><p>{stats.higherLower.correct} of {stats.higherLower.submitted} submitted</p></div>
  </dl>
    {highlight && <div className="tv-highlight" key={index}><p className="tv-kicker">Night’s highlights · {index + 1} of {highlights.length}</p><h3>{highlight.title}</h3><p>{view.teams.find(team => team.id === highlight.teamId)?.name}</p><p>{highlight.productName}</p><strong>{formatCents(highlight.amountCents)} {highlight.suffix}</strong></div>}
  </aside>;
}

function AwardCard({ award, view, index, count }: { award: Award; view: DisplayView; index: number; count: number }) {
  const description = award.metric === 'cents' ? formatCents(award.value) : award.metric === 'relative_error' ? `${(award.value * 100).toFixed(2)}% away` : `${award.value} ${award.metric === 'rank_gain' ? 'places climbed' : 'times'} `;
  return <section className="tv-center tv-award" key={award.key}><p className="tv-kicker">Christmas honours · {index + 1} of {count}</p><WrappedPresent/><h1>{award.title}</h1><div className="tv-award-teams">{view.teams.filter(team => award.teamIds.includes(team.id)).map(team => <TeamBadge key={team.id} team={team} compact/>)}</div><p>{description}</p>{award.teamIds.length > 1 && <p>A shared honour!</p>}</section>;
}

function Awards({ view, selected }: { view: DisplayView; selected?: number }) {
  const awards = view.final?.awards ?? [];
  const [current, setCurrent] = useState(0);
  useEffect(() => {
    if (selected !== undefined || current >= awards.length - 1) return;
    const timeout = setTimeout(() => setCurrent(index => index + 1), 9000);
    return () => clearTimeout(timeout);
  }, [selected, current, awards.length]);
  const index = Math.min(selected ?? current, awards.length - 1);
  const award = awards[index];
  return award ? <AwardCard award={award} view={view} index={index} count={awards.length}/> : <section className="tv-center"><Title eyebrow="Christmas honours">A round of applause for everyone!</Title><p>Thanks for bringing the Christmas spirit.</p></section>;
}

function Finale({ view, awardIndex, statIndex, podiumPage }: { view: DisplayView; awardIndex?: number; statIndex?: number; podiumPage?: number }) {
  const step = view.final?.step ?? 'intro';
  if (step === 'intro') return <section className="tv-center tv-final-intro"><p className="tv-kicker">What a night. What a game.</p><Marquee><h1>And the winners are…</h1></Marquee><p>Three prizes. A room full of Christmas spirit.</p></section>;
  if (step === 'first' || step === 'second' || step === 'third') return <Winners key={step} view={view} place={step === 'first' ? 1 : step === 'second' ? 2 : 3} {...(podiumPage === undefined ? {} : { selected: podiumPage })}/>;
  if (step === 'awards') return <Awards view={view} {...(awardIndex === undefined ? {} : { selected: awardIndex })}/>;
  return <section className="tv-final-standings"><Title eyebrow="The Christmas roll of honour">What a show!</Title><div className="tv-final-columns"><Standings view={view} compact/><Stats view={view} {...(statIndex === undefined ? {} : { selected: statIndex })}/></div></section>;
}

/** Server-free screen: every game fact comes exclusively from the supplied DisplayView. */
export function DisplayScreen({ view, status, reason, countdown, roomCode = '', previousLeaderboard, soundReady = true, onEnableSound, reducedMotion, awardIndex, statIndex, podiumPage }: DisplayScreenProps) {
  const browser = useDisplayBrowser();
  const [soundMessage, setSoundMessage] = useState<string | null>(null);
  const showOrnaments = view?.phase === 'lobby' || view?.phase === 'round_intro' || view?.phase === 'final' || (view?.phase === 'question' && view.activeQuestion?.stage === 'preview');
  let content: ReactNode;
  if (!view) content = <section className="tv-center"><WrappedPresent/><Title>{status === 'refused' ? 'This room isn’t available' : 'Getting the show ready…'}</Title><p>{status === 'refused' ? `Check the room code ${roomCode.toUpperCase()} with your host.` : 'We’ll be with you in a moment.'}</p>{reason && <p>{reason.message}</p>}</section>;
  else switch (view.phase) {
    case 'lobby': content = <Lobby view={view}/>; break;
    case 'round_intro': content = <RoundIntro view={view}/>; break;
    case 'question': content = <Question view={view} countdown={countdown}/>; break;
    case 'leaderboard': content = <section className="tv-leaderboard"><Title eyebrow="Every point counts">Who’s sleighing it?</Title><Standings view={view} previous={previousLeaderboard ?? null}/><p className="tv-suspense-line">{previousLeaderboard ? 'Movement since the last leaderboard' : 'The standings so far'}</p></section>; break;
    case 'final': content = <Finale view={view} {...(awardIndex === undefined ? {} : { awardIndex })} {...(statIndex === undefined ? {} : { statIndex })} {...(podiumPage === undefined ? {} : { podiumPage })}/>; break;
    case 'ended': content = <section className="tv-ended"><Title eyebrow="That’s a wrap">Merry Christmas, everyone!</Title><p>Thanks for playing!</p><Standings view={view}/></section>; break;
  }
  return <div className="tv-viewport" data-idle={browser.idle}>
    <ShowTheme surface="tv" className="tv-stage" {...(reducedMotion === undefined ? {} : { reducedMotion })}>
      <Snowfall count={20}/><div className="tv-stage-light tv-stage-light-left"/><div className="tv-stage-light tv-stage-light-right"/>
      {showOrnaments && <div className="tv-ornaments" aria-hidden="true"><Ornament colour="red"/><Ornament colour="gold"/></div>}
      <div className="tv-topline"><span>THE PRICE IS RIGHT <b>Christmas Edition</b></span><span>{view?.phase === 'lobby' ? 'Lobby' : `Room ${view?.roomCode ?? roomCode.toUpperCase()}`}</span></div>
      <div className="tv-content" role="main">{content}</div>
      <footer className="tv-footer"><span>{view?.phase === 'question' || view?.phase === 'round_intro' ? RETAIL_RULE : ''}</span></footer>
      {status !== 'live' && <div className="tv-connection"><ConnectionBanner status={status} reason={reason ?? null}/></div>}
      <div className="tv-controls" data-sound-needed={!soundReady}>
        {!soundReady && <Button aria-label="Tap to enable sound" onClick={async () => {
          try { setSoundMessage(await onEnableSound?.() ? null : 'Sound is unavailable. Tap to try again.'); }
          catch { setSoundMessage('Sound is unavailable. Tap to try again.'); }
        }}><Volume2 size="1.1em" aria-hidden="true"/>Enable sound</Button>}
        {!browser.idle && !browser.fullscreen && <Button variant="secondary" title="Fullscreen" aria-label="Fullscreen" onClick={browser.toggleFullscreen}><Maximize size="1.05em" aria-hidden="true"/></Button>}
      </div>
      {(soundMessage || browser.browserMessage) && <p className="tv-browser-message" role="status">{soundMessage ?? browser.browserMessage}</p>}
    </ShowTheme>
  </div>;
}
