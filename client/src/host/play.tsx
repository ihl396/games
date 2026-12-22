import { LockKeyhole, LockKeyholeOpen, Pause, Play, ExternalLink, ArrowRight } from 'lucide-react';
import { Button, Card, Countdown, Panel, formatCents, type CountdownValue, type HostCommandInput } from '../core';
import type { ResolvedQuestion } from '../../../shared/src';
import type { HostView } from '../../../shared/src/views';
import { legal, placeLabel, questionItems, questionName, stageLabels, type HostControls } from './model';
import { Preflight } from './preflight';

type SimpleCommand = Extract<HostCommandInput, { type: 'game.start' | 'round.begin' | 'question.present' | 'question.presentNext' | 'bidding.open' | 'timer.pause' | 'timer.resume' | 'bidding.close' | 'bids.reveal' | 'rebid.start' | 'price.reveal' | 'price.revealNext' | 'results.show' | 'leaderboard.show' | 'game.next' | 'final.start' | 'final.next' | 'game.end' }>;
type ShowAction = { type: SimpleCommand['type']; label: string } | { type: 'tiebreaker.start'; place: 1 | 2 | 3; label: string };
const flow: { type: SimpleCommand['type']; label: string }[] = [
  { type: 'game.start', label: 'Start the show' }, { type: 'round.begin', label: 'Get the first question ready' },
  { type: 'question.present', label: 'Show the product' }, { type: 'question.presentNext', label: 'Show the next item' },
  { type: 'bidding.open', label: 'Open bidding' }, { type: 'timer.resume', label: 'Resume bidding' },
  { type: 'bidding.close', label: 'Close bidding' }, { type: 'rebid.start', label: 'Give everyone a second chance' },
  { type: 'bids.reveal', label: 'Reveal the bids' }, { type: 'price.reveal', label: 'Reveal the price' },
  { type: 'price.revealNext', label: 'Reveal the next price' }, { type: 'results.show', label: 'Show the points' },
  { type: 'leaderboard.show', label: 'Show the standings' }, { type: 'game.next', label: 'Get the next question ready' },
  { type: 'final.start', label: 'Start the finale' }, { type: 'final.next', label: 'Continue the finale' },
];
function hasUnusedTiebreaker(view: HostView) {
  return view.lineup.tiebreakers.some(question => !view.history.some(entry => entry.question.id === question.id));
}
function offersSecondChance(view: HostView) {
  return view.activeQuestion?.attempt === 1 && view.activeQuestion.allOver === true && view.legalCommands.includes('rebid.start');
}
export function nextAction(view: HostView): ShowAction | null {
  if (offersSecondChance(view)) return { type: 'rebid.start', label: 'Give everyone a second chance' };
  const firstTie = prizeTies(view)[0];
  if (firstTie && view.legalCommands.includes('final.start')) {
    if (!hasUnusedTiebreaker(view)) return { type: 'final.start', label: 'Start the finale with shared places' };
    if (view.legalCommands.includes('tiebreaker.start')) return { type: 'tiebreaker.start', place: firstTie, label: `Run the tiebreaker for ${placeLabel(firstTie)} place` };
  }
  const action = flow.find(item => view.legalCommands.includes(item.type));
  if (!action) return view.legalCommands.includes('game.end') && view.phase === 'final' ? { type: 'game.end' as const, label: 'End the game' } : null;
  const q = view.activeQuestion;
  if (action.type === 'question.presentNext' && q && 'items' in q.question && q.presentationStep >= q.question.items.length - 1) return { ...action, label: 'Show the whole showcase' };
  if (action.type === 'price.revealNext' && q && q.revealProgress.revealedItemCount >= questionItems(q.question).length) return { ...action, label: 'Reveal the total' };
  if (action.type === 'final.next') {
    const next = view.final?.step;
    const places = next === 'intro' ? [3, 2, 1] : next === 'third' ? [2, 1] : next === 'second' ? [1] : [];
    const place = places.find(rank => view.leaderboard.some(entry => entry.rank === rank));
    return { ...action, label: place ? `Celebrate ${placeLabel(place)} place` : next === 'awards' ? 'Show the final standings' : 'Show the party awards' };
  }
  return action;
}
export function prizeTies(view: HostView): (1 | 2 | 3)[] {
  return ([1, 2, 3] as const).filter(place => view.leaderboard.some(entry => entry.rank <= place && view.leaderboard.filter(other => other.rank === entry.rank).length > 1 && entry.rank + view.leaderboard.filter(other => other.rank === entry.rank).length > place));
}
function sharedPrizes(view: HostView) {
  const ranks = [...new Set(view.leaderboard.filter(entry => entry.rank <= 3 && view.leaderboard.filter(other => other.rank === entry.rank).length > 1).map(entry => entry.rank))].sort((a, b) => a - b);
  return ranks.map(rank => {
    const names = view.leaderboard.filter(entry => entry.rank === rank).map(entry => view.teams.find(team => team.id === entry.teamId)?.name ?? 'Former team');
    return `${new Intl.ListFormat('en', { style: 'long', type: 'conjunction' }).format(names)} will share ${placeLabel(rank)} place and its prize.`;
  }).join(' ');
}
export function Standings({ view }: { view: HostView }) {
  return <Panel title="Standings"><ol className="host-standings">{view.leaderboard.map(entry => {
    const team = view.teams.find(team => team.id === entry.teamId);
    return <li key={entry.teamId}><span>{placeLabel(entry.rank)}</span><span>{team?.name ?? 'Former team'}</span><strong>{entry.totalPoints} pts</strong></li>;
  })}</ol>{!view.leaderboard.length && <p>Points will appear here once teams join.</p>}</Panel>;
}
export function PlayPanel({ controls: c, countdown }: { controls: HostControls; countdown: CountdownValue }) {
  const { view } = c; const q = view.activeQuestion; const next = nextAction(view);
  const eligible = q ? view.teams.filter(team => q.eligibleTeamIds.includes(team.id)) : [];
  const ties = prizeTies(view);
  const unusedTiebreaker = hasUnusedTiebreaker(view);
  const secondChance = offersSecondChance(view);
  const secondaryActions = flow.filter(action => action.type !== next?.type && legal(c, action.type));
  const tiebreakPlaces = legal(c, 'tiebreaker.start') && unusedTiebreaker ? ties.filter(place => next?.type !== 'tiebreaker.start' || next.place !== place) : [];
  const hasSecondaryActions = secondaryActions.length > 0 || legal(c, 'bidding.reopen') || tiebreakPlaces.length > 0;
  const tieNotice = ties.length > 0 && <p className={unusedTiebreaker ? 'host-warning' : 'host-note'}>{unusedTiebreaker ? `Prize places tied: ${ties.map(placeLabel).join(', ')}. Run sudden-death tiebreakers, starting with the highest place; play another if teams remain level.` : `No unused tiebreaker questions remain. ${sharedPrizes(view)}`}</p>;
  const timerActive = q?.timer.status === 'running' || q?.timer.status === 'paused';
  const waiting = q && {
    preview: 'Waiting for the host to show the product.',
    presenting: legal(c, 'question.presentNext') ? 'Waiting for the host to finish presenting the showcase.' : 'Waiting for the host to open bidding.',
    bidding: q.timer.status === 'expired' ? 'Bidding time is up. Waiting for bidding to close.' : 'Waiting for the host to open bidding.',
    closed: secondChance ? 'Waiting for the host to give everyone a second chance.' : 'Waiting for the host to reveal the bids or reopen bidding.',
    bids_revealed: secondChance ? 'Waiting for the host to give everyone a second chance.' : 'Waiting for the host to reveal the price.',
    price_reveal: q.revealProgress.totalRevealed ? 'Waiting for the host to show the points.' : q.revealProgress.revealedItemCount >= questionItems(q.question).length ? 'Waiting for the host to reveal the total.' : 'Waiting for the host to reveal the remaining prices.',
    results: 'Waiting for the host to show the standings or continue the show.',
  }[q.stage];
  const offline = view.teams.filter(team => team.captainId && !view.players.find(player => player.id === team.captainId)?.connected);
  const upcoming = view.lineup.rounds.flatMap<ResolvedQuestion>(round => round.questions).find(question => question.id !== q?.id && !view.history.some(entry => entry.question.id === question.id));
  const act = (action: ShowAction) => {
    if (action.type === 'tiebreaker.start') { c.attempt({ type: action.type, place: action.place }); return; }
    const { type } = action;
    if (type === 'final.start' && ties.length) c.confirm({ title: 'Start the finale with shared places?', label: 'Start the finale with shared places', description: sharedPrizes(view), destructive: unusedTiebreaker, action: () => c.execute({ type }) });
    else if (secondChance && (type === 'bids.reveal' || type === 'price.reveal')) c.confirm({ title: 'Reveal without a rebid?', label: 'Reveal without a rebid', description: 'Nobody will score on this question.', action: () => c.execute({ type }) });
    else if (type === 'game.end') c.confirm({ title: 'End this game?', label: 'End the game', description: 'The show will end now. Results remain available to export. Reset starts a new game.', action: () => c.execute({ type }) });
    else c.attempt({ type });
  };
  return <div className="host-play-layout"><section className={`host-cockpit${view.phase === 'lobby' ? ' host-cockpit-lobby' : ''}`} aria-label="Live show controls">
    <div className="host-on-air"><span className="host-kicker">{q ? `${stageLabels[q.stage]} · Attempt ${q.attempt}` : view.phase === 'lobby' ? 'Lobby' : view.round?.name ?? 'Your show'}</span><h2>{q ? questionName(q.question) : view.phase === 'ended' ? 'Game over' : view.round?.name ?? 'Ready to play?'}</h2>
      {q && <p className="host-note">{[...new Set(questionItems(q.question).map(item => item.product.retailer))].join(' · ')}</p>}
      {q && <p className="host-secret"><LockKeyhole aria-hidden="true" size={15}/> {formatCents(q.actualTotalCents)}{q.higherLowerAnswer && ` · Answer: ${q.higherLowerAnswer}`}</p>}
      {q?.question.type === 'higher_lower' && <p>Proposed price {formatCents(q.question.proposedPriceCents)}</p>}
    </div>
    {timerActive ? <div className="host-timer"><Countdown value={countdown}/><div className="host-row">
      {legal(c, 'timer.pause') && <Button variant="secondary" disabled={c.disabled} onClick={() => c.attempt({ type: 'timer.pause' })} aria-label="Pause" title="Pause"><Pause aria-hidden="true" size={20}/></Button>}
      {legal(c, 'timer.resume') && <Button variant="secondary" disabled={c.disabled} onClick={() => c.attempt({ type: 'timer.resume' })} aria-label="Resume" title="Resume"><Play aria-hidden="true" size={20}/></Button>}
      {legal(c, 'timer.extend') && <Button variant="secondary" disabled={c.disabled} onClick={() => c.attempt({ type: 'timer.extend' })}>+{view.settings.extendSeconds}s</Button>}
      {legal(c, 'bidding.close') && <Button variant="secondary" disabled={c.disabled} onClick={() => c.attempt({ type: 'bidding.close' })}>Close</Button>}
    </div></div> : waiting && <p className="show-sr">{waiting}</p>}
    {q && <div className="host-bid-monitor" aria-label="Live bids"><div className="host-row host-between"><strong>Bids · {q.lockedBids.length}/{eligible.length} locked</strong><span>{c.disabled ? 'Snapshot' : q.timer.status === 'paused' ? 'Paused' : 'Live'}</span></div>
      <div className="host-bid-grid">{eligible.map(team => {
        const bid = q.lockedBids.find(bid => bid.teamId === team.id); const captain = view.players.find(player => player.id === team.captainId);
        return <article key={team.id} className="host-bid" data-locked={!!bid}>
          <span className="host-bid-name">{team.name}</span>
          <strong>{bid ? bid.value.kind === 'price' ? formatCents(bid.value.amountCents) : bid.value.choice === 'higher' ? 'Higher' : 'Lower' : 'Waiting'}</strong>
          {!captain?.connected && <span>Captain offline</span>}
          {bid && (legal(c, 'bid.unlock')
            ? <Button className="host-unlock" variant="secondary" disabled={c.disabled} title="Unlock bid" aria-label={`Unlock ${team.name} bid`} onClick={() => c.attempt({ type: 'bid.unlock', teamId: team.id })}>
              <LockKeyhole size={17} aria-hidden="true"/><LockKeyholeOpen size={17} aria-hidden="true"/>
            </Button>
            : <LockKeyhole className="host-lock" aria-label="Locked" size={16}/>)}
        </article>;
      })}</div></div>}
    {q?.allOver && <p className="host-warning">Every submitted bid is over.{secondChance ? ' Give everyone a second chance before revealing the answer.' : ' No rebid remains; these bids earn no points.'}</p>}
    {view.phase === 'lobby' && <Preflight view={view}/>}
    <div className="host-next">{next ? <Button className="host-next-button" disabled={c.disabled} onClick={() => act(next)}>{next.label}<ArrowRight size={20} aria-hidden="true"/></Button> : <p>{view.phase === 'ended' ? 'Export the results or reset in Recovery for another game.' : 'Waiting for the next available action.'}</p>}
      {view.phase === 'lobby' && <p className="host-note">Starting closes registration.</p>}
    </div>
  </section><div className="host-side">
    {offline.length > 0 && <aside className="host-warning"><strong>Captain offline</strong><p>{offline.map(team => team.name).join(', ')}. Open Roster to choose a connected captain.</p>{offline.some(team => view.players.some(player => player.id === team.captainId && player.isBot)) && <p>After a server restart, disconnected simulated players must be removed and added again in Roster.</p>}</aside>}
    {hasSecondaryActions ? <Panel title="Other show controls"><div className="host-stack">{secondaryActions.map(action => <Button key={action.type} variant="secondary" disabled={c.disabled} onClick={() => act(action)}>{action.label}</Button>)}
      {legal(c, 'bidding.reopen') && <Button variant="secondary" disabled={c.disabled} onClick={() => c.attempt({ type: 'bidding.reopen' })}>Reopen bidding · {view.settings.reopenSeconds}s</Button>}
      {tiebreakPlaces.map(place => <Button key={place} variant="secondary" disabled={c.disabled} onClick={() => c.attempt({ type: 'tiebreaker.start', place })}>Run the tiebreaker for {placeLabel(place)} place</Button>)}
    </div>{tieNotice}</Panel> : tieNotice}
    {q && <Panel title="Notes">{questionItems(q.question).map(({ product, quantity }, index) => <div className="host-product-line" key={`${product.id}-${index}`}><strong>{quantity > 1 && `${quantity} × `}{product.name}</strong><p>{product.retailer} · {formatCents(product.priceCents)}{quantity > 1 && ` each · ${formatCents(product.priceCents * quantity)} total`}</p><p>{product.description}</p>{product.needsRecheck && <p className="host-warning">Price needs re-checking</p>}<a href={product.sourceUrl} target="_blank" rel="noreferrer" aria-label={`Source for ${product.name}`}><ExternalLink size={15} aria-hidden="true"/> Source</a></div>)}
      {'items' in q.question && <p>Presentation: {Math.min(q.presentationStep + 1, q.question.items.length)} of {q.question.items.length} items{q.presentationStep >= q.question.items.length ? ' · Whole package shown' : ''}. Revealed {q.revealProgress.revealedItemCount} item prices{q.revealProgress.totalRevealed ? ' and the total' : '; total still hidden'}.</p>}
      {q.results && <ul>{q.results.map(result => <li key={result.teamId}>{view.teams.find(team => team.id === result.teamId)?.name}: +{result.points} points ({result.outcome})</li>)}</ul>}
    </Panel>}
    {view.final && <Panel title="Finale on screen"><p>{({ intro: 'Welcome to the finale', third: 'Celebrating third place', second: 'Celebrating second place', first: 'Celebrating first place', awards: 'Party awards', standings: 'Final standings' })[view.final.step]}</p>{view.final.awards.map(award => <p key={award.key}>{award.title} · {award.teamIds.map(id => view.teams.find(team => team.id === id)?.name).join(', ')}</p>)}<p>{view.final.stats.questionsPlayed} questions played · {view.final.stats.exactBids} exact bids</p></Panel>}
    <Standings view={view}/>
    <Card><h3>Next</h3>{upcoming ? <><strong>{questionName(upcoming)}</strong><p>{formatCents(questionItems(upcoming).reduce((sum, item) => sum + item.product.priceCents * item.quantity, 0))}</p></> : <p>Prize tiebreakers, then the grand finale.</p>}</Card>
  </div></div>;
}
