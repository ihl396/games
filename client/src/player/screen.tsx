import { useCallback, useRef, useState } from 'react';
import { ChevronDown, Crown, Gift, Hourglass, LockKeyhole, MessageCircle, Pause, Timer, Trophy, Users } from 'lucide-react';
import type { Ack, AppError } from '../../../shared/src/commands';
import { DEFAULT_TEAM_NAMES, LIMITS } from '../../../shared/src/constants';
import { itemCount } from '../../../shared/src/itemCount';
import type { PlayerView, PublicActiveQuestion, PublicTeam } from '../../../shared/src/views';
import type { TeamQuestionResult } from '../../../shared/src/results';
import { Button, Card, ConnectionBanner, Input, Panel, PlayerChip, PriceDisplay, ProductImage, ScoreCounter, TeamBadge, Toast, formatCents, readAppError, type ConnectionStatus, type CountdownValue, type PlayerCommandInput } from '../core';
import { BidControls, answerText } from './bid-controls';
import { PhoneFrame } from './phone-frame';
import './player.css';

export interface PlayerScreenProps {
  roomCode: string;
  view: PlayerView | null;
  status: ConnectionStatus;
  reason: AppError | null;
  needsCredentials: boolean;
  storageWarning: string | null;
  pendingCount: number;
  countdown: CountdownValue;
  send: (command: PlayerCommandInput) => Promise<Ack>;
  join: (name: string) => Promise<unknown>;
  restoring?: boolean;
  recoveryError?: string | null;
}

type Execute = (command: PlayerCommandInput, success: string) => Promise<Ack>;
function members(view: PlayerView, team: PublicTeam) {
  return view.players.filter(player => team.memberIds.includes(player.id));
}

function TeamRoster({ view, team }: { view: PlayerView; team: PublicTeam }) {
  return <div className="player-roster">{members(view, team).map(player => <PlayerChip key={player.id} player={player} captain={team.captainId === player.id}/>)}</div>;
}

function TeamPicker({ view, busy, execute }: { view: PlayerView; busy: boolean; execute: Execute }) {
  const [name, setName] = useState('');
  const used = new Set(view.teams.map(team => team.name.toLocaleLowerCase('en-US')));
  const defaults = DEFAULT_TEAM_NAMES.filter(candidate => !used.has(candidate.toLocaleLowerCase('en-US')));
  const limitReached = view.teams.length >= view.settings.maxTeams;
  return <section className="player-stack" aria-label="Choose your team">
    <h2 className="show-title">Choose a team</h2>
    {view.teams.map(team => {
      const seats = Math.max(0, view.settings.teamCapacity - team.memberIds.length);
      const own = team.id === view.ownTeam?.teamId;
      return <Card key={team.id} className="player-team-choice">
        <div><TeamBadge team={team} compact/><p className="show-hint"><Users size={15} aria-hidden="true"/> {team.memberIds.length}/{view.settings.teamCapacity} players</p></div>
        <Button variant="secondary" aria-label={own ? 'Your team' : seats ? `Join ${team.name}` : `${team.name} is full`} disabled={busy || own || !seats} onClick={() => void execute({ type: 'team.join', teamId: team.id }, `Joined ${team.name}.`)}>{own ? 'Yours' : seats ? 'Join' : 'Full'}</Button>
        <TeamRoster view={view} team={team}/>
      </Card>;
    })}
    {limitReached ? <p role="status">Team limit reached. Join an open team or ask the host.</p> : <Panel title="Create a team"><form className="player-stack" onSubmit={event => { event.preventDefault(); if (name.trim() && !busy) void execute({ type: 'team.create', name: name.trim() }, 'Team created.'); }}>
      <p>You’ll be captain.</p>
      {defaults.length > 0 && <div className="player-default-names">{defaults.map(candidate => <Button key={candidate} variant={name === candidate ? 'primary' : 'secondary'} aria-pressed={name === candidate} disabled={busy} onClick={() => setName(candidate)}>{candidate}</Button>)}</div>}
      <Input label="Team name" placeholder="Pick a name or type your own" value={name} maxLength={LIMITS.teamName} disabled={busy} enterKeyHint="go" onChange={event => setName(event.target.value)}/>
      <Button type="submit" disabled={busy || !name.trim()}>Create team</Button>
    </form></Panel>}
  </section>;
}

function Standings({ view }: { view: PlayerView }) {
  return <Panel title="Standings"><ol className="player-standings">{view.leaderboard.map(entry => {
    const team = view.teams.find(candidate => candidate.id === entry.teamId);
    if (!team) return null;
    const own = team.id === view.ownTeam?.teamId;
    return <li key={team.id} className={own ? 'player-own-standing' : ''} aria-current={own ? 'true' : undefined}><span className="player-rank">{entry.rank}</span><TeamBadge team={team} compact/><ScoreCounter points={entry.totalPoints}/></li>;
  })}</ol></Panel>;
}

function resultText(result: TeamQuestionResult, tiebreaker: boolean) {
  if (result.outcome === 'missing') return 'No answer in time';
  if (result.outcome === 'correct') return 'Correct!';
  if (result.outcome === 'incorrect') return 'Not this time';
  if (result.outcome === 'exact') return 'Exact price!';
  const difference = result.differenceCents === null ? '' : formatCents(result.differenceCents);
  if (tiebreaker) return `${difference} away — going over is allowed`;
  return result.outcome === 'over' ? `${difference} over the price` : `${difference} under the price`;
}

type Presented = Exclude<PublicActiveQuestion, { stage: 'preview' }>;

function Products({ active }: { active: Presented }) {
  const { question } = active;
  const items = 'items' in question ? question.items : [{ product: question.product, quantity: 1 }];
  const prices = 'revealedPrices' in active ? active.revealedPrices : null;
  const showing = active.stage === 'presenting';
  return <section className="player-stack" aria-label="Products">
    {'title' in question && showing && <div>
      <h2 className="show-title">{question.title}</h2>
      {question.subtitle && <p>{question.subtitle}</p>}
    </div>}
    {items.map(({ product, quantity }) => {
      const price = prices?.items.find(item => item.productId === product.id);
      return <article className="player-product" key={product.id}>
        <ProductImage product={product}/>
        <div>
          <h3>{quantity > 1 && <span>{quantity} × </span>}{product.name}</h3>
          <p className="show-hint">{product.retailer}{product.membershipPricing && ' · Membership price'}</p>
          {price && <p className="player-item-price">{formatCents(price.unitPriceCents)} each{quantity > 1 && ` · ${formatCents(price.subtotalCents)} for ${quantity}`}</p>}
        </div>
        <details className="player-details" open={showing && items.length === 1}>
          <summary>Details <ChevronDown size={17} aria-hidden="true"/></summary>
          {!!product.brand && <strong>{product.brand}</strong>}
          <p>{product.description}</p>
          <p>{product.packageSize}</p>
          {product.specs.length > 0 && <ul>{product.specs.map((spec, index) => <li key={index}>{spec}</li>)}</ul>}
        </details>
      </article>;
    })}
  </section>;
}

function QuestionSummary({ active, countdown }: { active: Presented; countdown: CountdownValue }) {
  const { question } = active;
  const ticking = active.stage === 'bidding';
  const Clock = countdown.paused ? Pause : Timer;
  return <section className="player-question-summary" data-urgent={countdown.urgent && ticking} aria-label="Current item">
    {ticking && <div className="show-countdown" data-paused={countdown.paused}>
      <div className="show-countdown-track" aria-hidden="true"><span style={{ transform: `scaleX(${countdown.progress})` }}/></div>
    </div>}
    <div>
      {'items' in question
        ? <><strong>{question.title}</strong><p>{itemCount(question.items)}</p></>
        : <div>{question.product.name}{!question.product.name.includes(' — ') && question.product.packageSize && ` · ${question.product.packageSize}`}</div>}
      {question.type === 'higher_lower' && <p className="player-comparison">Compare with {formatCents(question.proposedPriceCents)}</p>}
    </div>
    {ticking && <span className="player-clock" role="timer" aria-label={`${countdown.seconds} seconds${countdown.paused ? ', paused' : ''}`}>
      <Clock size={19} aria-hidden="true"/>{countdown.seconds}s
    </span>}
  </section>;
}

function QuestionContent({ view, countdown }: { view: PlayerView; countdown: CountdownValue }) {
  const active = view.activeQuestion;
  if (!active) return <Panel title="Hang tight"><p>The next question is coming up.</p></Panel>;
  const round = active.type === 'tiebreaker' ? 'Prize tiebreaker' : view.round?.name ?? 'Question';
  if (active.stage === 'preview') return <Panel title={round}><p>Question {active.questionNumber} of {active.questionCount}</p></Panel>;
  const eligible = !!view.ownTeam && active.eligibleTeamIds.includes(view.ownTeam.teamId);
  const locked = view.ownTeam?.lockedBid;
  const bidding = active.stage === 'bidding';
  const showing = active.stage === 'presenting';
  const teamResult = active.stage === 'results' ? active.results.find(result => result.teamId === view.ownTeam?.teamId) : null;
  const suggestions = view.ownTeam?.suggestions ?? [];
  const title = {
    presenting: 'Up next', bidding: '', closed: 'Bidding closed', bids_revealed: 'Team bids',
    price_reveal: 'The price is…', results: 'How did you do?',
  }[active.stage];
  return <>
    <section className="player-stack" aria-label="Question status">
      <div className="player-round">
        <p className="show-eyebrow">{round} · {active.questionNumber}/{active.questionCount}</p>
        {bidding && <span><LockKeyhole size={15} aria-hidden="true"/>{active.lockedTeamIds.length}/{active.eligibleTeamIds.length} locked</span>}
      </div>
      {title && <h1 className="show-title">{title}</h1>}
      {!eligible && <Card><strong>{active.type === 'tiebreaker' ? 'You’re spectating this tiebreaker' : 'You’re watching this question'}</strong></Card>}
      {active.attempt === 2 && (showing || bidding) && <Card role="status"><strong>Everyone went over — fresh guesses!</strong><p>Previous bids and suggestions cleared.</p></Card>}
      {active.type === 'tiebreaker' && eligible && (showing || bidding) && <p>Closest wins, even over. This decides places only.</p>}
      {showing && <p>Wait for bidding to open.</p>}
      {bidding && active.timer.status === 'paused' && <p role="status">Paused. Your answer stays here.</p>}
      {bidding && countdown.seconds === 0 && active.timer.status !== 'paused' && <p role="status">Time’s up.</p>}
      {locked && active.stage === 'closed' && <strong role="status">✓ Locked in · {answerText(locked)}</strong>}
      {active.stage === 'closed' && eligible && !locked && <Card role="status"><strong>You were not in time</strong><p>Only locked answers count. Connection issue? Ask the host.</p></Card>}
      {(showing || bidding) && <>
        {active.question.type === 'higher_lower' && showing && <PriceDisplay label="Higher or lower?" cents={active.question.proposedPriceCents}/>}
        <Products active={active}/>
        {!locked && <p className="show-hint">{'items' in active.question && 'One bid for the whole package. '}Regular retail price — no sales, no coupons.</p>}
      </>}
      {'revealedPrices' in active && <PriceDisplay cents={active.revealedPrices.totalRevealed ? active.revealedPrices.actualTotalCents : null}
        label={active.revealedPrices.totalRevealed && active.revealedPrices.higherLowerAnswer || ('items' in active.question ? 'Total' : 'Retail price')}/>}
      {teamResult && <Panel className="player-result" title={resultText(teamResult, active.type === 'tiebreaker')}><ScoreCounter points={teamResult.points} label="points earned"/></Panel>}
    </section>
    {bidding && locked && <ul className="player-locks" aria-label="Team bid status">
      {view.teams.filter(team => active.eligibleTeamIds.includes(team.id)).map(team => {
        const ready = active.lockedTeamIds.includes(team.id);
        const State = ready ? LockKeyhole : Hourglass;
        return <li key={team.id}><TeamBadge team={team} compact/><State role="img" aria-label={ready ? 'Locked' : 'Waiting'} size={17}/></li>;
      })}
    </ul>}
    {bidding && eligible && !locked && <section className="player-suggestions" aria-label="Team suggestions">
      <div><h2><MessageCircle size={18} aria-hidden="true"/>Suggestions</h2><span className="show-hint"><LockKeyhole size={14} aria-hidden="true"/>Team only</span></div>
      {suggestions.length ? <ul className="player-answer-list">{suggestions.map(suggestion => <li key={suggestion.playerId}>
        <span>{view.players.find(player => player.id === suggestion.playerId)?.name ?? 'Teammate'}{suggestion.playerId === view.playerId ? ' (you)' : ''}</span><strong>{answerText(suggestion.value)}</strong>
      </li>)}</ul> : <p className="show-hint">No suggestions yet.</p>}
      {view.teams.find(team => team.id === view.ownTeam?.teamId)?.captainId !== view.playerId && <p className="show-hint">Only your captain locks bids.</p>}
    </section>}
    {'answers' in active && <Panel title={active.stage === 'bids_revealed' ? undefined : 'Team bids'}><ul className="player-answer-list">{view.teams.filter(team => active.eligibleTeamIds.includes(team.id)).map(team => {
      const answer = active.answers.find(item => item.teamId === team.id);
      const result = active.stage === 'results' ? active.results.find(item => item.teamId === team.id) : null;
      return <li key={team.id}><TeamBadge team={team} compact/><strong>{answer ? answerText(answer.value) : 'No answer in time'}</strong>{result && <p>{resultText(result, active.type === 'tiebreaker')} · {result.points} points</p>}</li>;
    })}</ul>{active.allOver && <p>All bids went over.</p>}</Panel>}
    {!showing && !bidding && <Products active={active}/>}
    {active.stage === 'results' && <Standings view={view}/>}
  </>;
}

function Finale({ view }: { view: PlayerView }) {
  const step = view.final?.step ?? 'intro';
  const showStandings = view.phase === 'ended' || step === 'standings';
  const showAwards = showStandings || step === 'awards';
  const revealedPlaces = step === 'third' ? [3] : step === 'second' ? [3, 2] : step === 'first' || showAwards ? [3, 2, 1] : [];
  const placing = view.leaderboard.find(entry => entry.teamId === view.ownTeam?.teamId);
  const showPlacing = placing && (showStandings || revealedPlaces.includes(placing.rank));
  const prize = view.settings.prizes.find(item => item.place === placing?.rank);
  return <section className="player-stack" aria-label="Finale">
    {showPlacing || showStandings ? <Panel className="player-wrap" title={view.phase === 'ended' ? 'Thanks for playing!' : 'That’s a wrap!'}>
      {placing ? <>
        <div><strong><Trophy size={19} aria-hidden="true"/> place {placing.rank}</strong><ScoreCounter points={placing.totalPoints}/></div>
        {prize ? <p className="player-prize"><Gift size={19} aria-hidden="true"/><strong>{prize.name}</strong></p> : <p>No podium prize this time.</p>}
      </> : <p>Thanks for being part of the party!</p>}
    </Panel> : <Panel title="Eyes on the TV"><p>The host is announcing the results.</p></Panel>}
    {showAwards && view.final?.awards.filter(award => award.teamIds.includes(view.ownTeam?.teamId ?? '')).map(award => <Card key={award.key}><p className="show-eyebrow">Your team’s award</p><h2 className="show-title">{award.title}</h2></Card>)}
    {showStandings && <Standings view={view}/>}
  </section>;
}

export function PlayerScreen({ roomCode, view, status, reason, needsCredentials, storageWarning, pendingCount, countdown, send, join, restoring = false, recoveryError = null }: PlayerScreenProps) {
  const [name, setName] = useState('');
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [switching, setSwitching] = useState(false);
  const [working, setWorking] = useState(false);
  const inFlight = useRef(false);
  const [feedback, setFeedback] = useState<{ scope: string; message: string; tone: 'success' | 'error' } | null>(null);
  const dismiss = useCallback(() => setFeedback(null), []);
  const active = view?.activeQuestion;
  // Bind even a late acknowledgement to the screen that issued it.
  const scope = `${view?.playerId}:${view?.phase}:${active?.id}:${active?.attempt}:${view?.ownTeam?.teamId}`;
  const notice = feedback?.scope === scope && (feedback.tone === 'error' || !view?.ownTeam?.lockedBid) ? feedback : null;
  const team = view?.teams.find(candidate => candidate.id === view.ownTeam?.teamId);
  const captain = team?.captainId === view?.playerId;
  const busy = working || pendingCount > 0;
  const execute: Execute = async (command, success) => {
    if (inFlight.current) return { ok: false, error: { code: 'CONFLICT', message: 'Your previous action is still being confirmed.' } };
    inFlight.current = true; setWorking(true); setFeedback(null);
    let ack: Ack;
    try { ack = await send(command); }
    catch (failure) { ack = { ok: false, error: readAppError(failure) ?? { code: 'INTERNAL', message: 'We couldn’t confirm that action. Check your connection and try again.' } }; }
    inFlight.current = false; setWorking(false);
    setFeedback({ scope, message: ack.ok ? success : ack.error.message, tone: ack.ok ? 'success' : 'error' });
    if (ack.ok && (command.type === 'team.create' || command.type === 'team.join')) setSwitching(false);
    return ack;
  };
  const liveQuestion = view?.phase === 'question' && active?.stage === 'bidding';
  const eligible = !!view?.ownTeam && !!active?.eligibleTeamIds.includes(view.ownTeam.teamId);
  const canBid = liveQuestion && eligible && !view?.ownTeam?.lockedBid;
  const canChooseTeam = !!view?.registrationOpen && view.phase !== 'ended' && (!team || view.phase === 'lobby');
  const nameForm = needsCredentials || (status === 'refused' && (reason?.code === 'UNAUTHORIZED' || reason?.code === 'FORBIDDEN'));
  return <PhoneFrame>
    <title>The Price Is Right: Christmas Edition</title>
    <header className="player-header"><span>The Price Is Right: Christmas Edition</span><span>{roomCode}</span></header>
    <div className="player-connection"><ConnectionBanner status={nameForm ? 'live' : status} reason={reason} storageWarning={storageWarning}/></div>
    <main className="player-content">
      {restoring ? <Panel title="Welcome back"><p role="status">Restoring your place from the rejoin link…</p></Panel> : nameForm ? <Panel title="You’re almost in"><form className="player-stack" onSubmit={event => {
        event.preventDefault(); if (joining || !name.trim()) return; setJoining(true); setJoinError(null);
        void join(name.trim()).catch((failure: unknown) => setJoinError(readAppError(failure)?.message ?? (failure instanceof Error ? failure.message : 'Unable to join. Please try again.'))).finally(() => setJoining(false));
      }}>
        {recoveryError && <p role="alert">{recoveryError}</p>}
        {reason && reason.message !== 'Join this room to play.' && <div role="alert"><p>{reason.message}</p><p>Your session is no longer active. You may have been removed or your rejoin link may have replaced it. Enter your name to join, or ask the host for a fresh rejoin link.</p></div>}
        <Input label="Display name" hint="Up to 20 characters." value={name} maxLength={LIMITS.playerName} autoComplete="nickname" enterKeyHint="go" error={joinError} disabled={joining} onChange={event => setName(event.target.value)}/>
        <Button type="submit" busy={joining} disabled={!name.trim()}>Let’s play</Button><a href="/">Change room</a>
      </form></Panel> : !view ? <Panel title={status === 'refused' ? 'We couldn’t open this room' : 'Getting your place ready'}><p>{status === 'refused' ? 'Check the room code with the host.' : 'Your team and game will appear here as soon as we connect.'}</p>{status === 'refused' && <a href="/">Enter a room code</a>}</Panel> : <>
        {team && <section className="player-team" aria-label="Your team">
          <details className="player-details" open={view.phase === 'lobby'}>
            <summary>
              <TeamBadge team={team} compact/>
              <span className="player-role">{captain ? <><Crown size={16} aria-hidden="true"/>Captain</> : <><Users size={16} aria-hidden="true"/>Teammate</>}</span>
              <ChevronDown size={18} aria-hidden="true"/>
            </summary>
            <TeamRoster view={view} team={team}/>
            {view.phase === 'lobby' && <p role="status">{captain ? 'You’re the captain. You submit your team’s official answer.' : `${view.players.find(player => player.id === team.captainId)?.name ?? 'Your captain'} locks the team’s answer.`}</p>}
          </details>
          {view.ownTeam?.canClaimCaptain && <Card className="player-stack">
            <p>Your captain is offline.</p>
            <Button disabled={busy || status !== 'live'} onClick={() => void execute({ type: 'captain.claim' }, 'You’re now captain.')}>Take over as captain</Button>
          </Card>}
        </section>}
        {canChooseTeam && (!team || switching) ? <><TeamPicker view={view} busy={busy || status !== 'live'} execute={execute}/>{team && <Button variant="secondary" onClick={() => setSwitching(false)}>Keep my team</Button>}</> : <>
          {!team && <Panel title="You need a team"><p>Registration is closed. Ask the host to place you on a team or reopen registration.</p></Panel>}
          {view.phase === 'lobby' ? <Panel className="player-stack" title="You’re on the list!">
            <p>{view.registrationOpen ? 'Waiting for the host.' : 'Registration closed. Your team is set.'}</p>
            {canChooseTeam && <Button variant="secondary" onClick={() => setSwitching(true)}>Change teams</Button>}
          </Panel> : view.phase === 'round_intro' ? <Panel title={view.round?.name ?? 'A new round'}>
            <p>Round {view.round?.number ?? ''} starts soon.</p>
          </Panel> : view.phase === 'leaderboard' ? <><h1 className="show-title">Look at you go!</h1><Standings view={view}/></>
            : view.phase === 'final' || view.phase === 'ended' ? <Finale view={view}/> : <QuestionContent view={view} countdown={countdown}/>}
        </>}
      </>}
    </main>
    {(notice || busy) && <div className="player-feedback">
      {notice && <Toast {...notice} durationMs={notice.tone === 'error' ? 0 : 3500} onDismiss={dismiss}/>}
      {busy && <p role="status">{status === 'reconnecting' ? 'Your action is waiting for the connection. Keep this page open.' : 'Sending…'}</p>}
    </div>}
    {!nameForm && !restoring && view?.phase === 'question' && active && (active.stage === 'bidding' || active.stage === 'closed' || active.stage === 'bids_revealed' || active.stage === 'price_reveal') && <QuestionSummary active={active} countdown={countdown}/>}
    {!nameForm && !restoring && canBid && active && <BidControls key={`${active.id}:${active.attempt}:${team?.id}:${team?.captainId}`} captain={captain} choiceQuestion={active.type === 'higher_lower'} enabled={status === 'live' && 'timer' in active && active.timer.status === 'running' && countdown.seconds > 0} busy={busy} execute={execute}/>}
    {!nameForm && !restoring && liveQuestion && view?.ownTeam?.lockedBid && <footer className="player-dock player-lock-footer" role="status"><strong>✓ Locked in · {answerText(view.ownTeam.lockedBid)}</strong></footer>}
  </PhoneFrame>;
}
