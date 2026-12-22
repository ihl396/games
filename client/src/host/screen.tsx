import { Clapperboard, Users, SlidersHorizontal, ListChecks, LifeBuoy, LockKeyhole, Tv, ArrowUpRight, RotateCw } from 'lucide-react';
import { useRef, useState } from 'react';
import { Button, Card, ConfirmDialog, ConnectionBanner, Input, JoinQRCode, Panel, ShowTheme, Toast, type HostCommandInput } from '../core';
import { errorMessage, loginErrorMessage, phaseLabels, type Confirmation, type HostControls, type HostPanel, type HostScreenProps } from './model';
import { PlayPanel } from './play';
import { RosterPanel } from './roster';
import { isLocalhost, NetworkSettings, SettingsPanel } from './settings';
import { QuestionsPanel } from './questions';
import { RecoveryPanel } from './recovery';
import './host.css';

export function HostScreen(props: HostScreenProps) {
  const [panel, setPanel] = useState<HostPanel>(props.initialPanel ?? 'show');
  const [password, setPassword] = useState(''); const [working, setWorking] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(props.initialError ? { text: props.initialError, error: true } : null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const latest = useRef(props); latest.current = props; const inFlight = useRef(false);
  const disabled = working || !!props.loading || (props.pendingCount ?? 0) > 0 || (props.selectedRoom !== null && props.status !== 'live');
  async function task<T>(work: () => Promise<T>, success?: string): Promise<T> {
    if (inFlight.current || (latest.current.pendingCount ?? 0) > 0) throw new Error('Please wait for the current request.');
    if (latest.current.selectedRoom && latest.current.status !== 'live') { const error = new Error('The room is disconnected. Wait for a fresh connection before making changes.'); setMessage({ text: error.message, error: true }); throw error; }
    inFlight.current = true; setWorking(true); setMessage(null);
    try { const result = await work(); if (success) setMessage({ text: success, error: false }); return result; }
    catch (error) { setMessage({ text: errorMessage(error), error: true }); throw error; }
    finally { inFlight.current = false; setWorking(false); }
  }
  const execute: HostControls['execute'] = command => task(async () => {
    if (!latest.current.view?.legalCommands.includes(command.type)) throw new Error('This action is no longer available. Check the current show controls.');
    const ack = await latest.current.send(command); if (!ack.ok) throw Object.assign(new Error(ack.error.message), { code: ack.error.code }); return ack.data;
  });
  const attempt = (command: HostCommandInput) => { void execute(command).catch(() => {}); };
  const view = props.view;
  const controls: HostControls | null = view ? { view, disabled, api: props.api, execute, attempt, task, confirm: setConfirmation } : null;
  return <ShowTheme surface="host" className="host-surface"><main className="host-shell">
    <header className="host-header">
      <div>
        <p className="host-kicker"><LockKeyhole aria-hidden="true" size={13}/>Private host</p>
        <h1>{view ? <>{view.roomCode}<small>{phaseLabels[view.phase]}</small></> : 'Christmas Edition'}</h1>
      </div>
      {props.signedIn && <div className="host-row">
        {props.selectedRoom && <Button variant="secondary" disabled={working || (props.pendingCount ?? 0) > 0} onClick={() => { setPanel('show'); props.onSelectRoom(null); }}>Rooms</Button>}
        {view && <a className="host-link" aria-label="Open TV ↗" href={`/display/${encodeURIComponent(view.roomCode)}`} target="_blank" rel="noreferrer"><Tv size={19} aria-hidden="true"/>TV<ArrowUpRight size={16} aria-hidden="true"/></a>}
      </div>}
    </header>
    {props.signedIn && props.selectedRoom && <ConnectionBanner status={props.status} reason={props.reason ?? null} storageWarning={props.storageWarning ?? null}/>}
    {!props.signedIn && props.reason && <p role="alert" className="host-warning">{props.reason.message}</p>}
    {!props.selectedRoom && props.storageWarning && <p role="status" className="host-warning">{props.storageWarning}</p>}
    {props.error && <p role="alert" className="host-warning">{props.error}</p>}
    {message && <Toast message={message.text} tone={message.error ? 'error' : 'success'} durationMs={0} onDismiss={() => setMessage(null)}/>}
    {!props.signedIn ? <div className="host-entry"><Panel title="Host sign-in"><form className="host-stack" onSubmit={event => {
      event.preventDefault(); if (working) return; setWorking(true); setMessage(null);
      void props.onLogin(password).then(() => setPassword('')).catch(error => setMessage({ text: loginErrorMessage(error), error: true })).finally(() => setWorking(false));
    }}><Input label="Host password" name="password" type="password" autoComplete="current-password" required value={password} onChange={event => setPassword(event.target.value)}/><Button type="submit" busy={working}>Sign in</Button><p className="host-note">This device remembers your sign-in.</p></form></Panel></div> : !props.selectedRoom ? <div className="host-entry host-stack"><Panel title="Your rooms"><div className="host-row"><Button disabled={working || props.loading} onClick={() => { void task(props.onCreateRoom).catch(() => {}); }} aria-label="Create a room">New room</Button><Button variant="secondary" disabled={working || props.loading} onClick={() => { void task(props.onRefreshRooms).catch(() => {}); }} aria-label="Refresh rooms" title="Refresh rooms"><RotateCw size={20} aria-hidden="true"/></Button></div>{props.loading && <p role="status">Loading rooms…</p>}{!props.loading && props.rooms.length === 0 && <p>No rooms yet.</p>}<div className="host-stack">{props.rooms.map(room => <Card key={room.roomCode}><div className="host-row host-between"><div><h3>{room.roomCode}</h3><p>{phaseLabels[room.phase]} · {room.playerCount} players · {room.teamCount} teams</p><p>{room.registrationOpen ? 'Registration open' : 'Registration locked'}</p></div><Button variant="secondary" disabled={working} onClick={() => props.onSelectRoom(room.roomCode)}>Open {room.roomCode}</Button><a href={`/display/${encodeURIComponent(room.roomCode)}`} target="_blank" rel="noreferrer">Open TV ↗</a></div></Card>)}</div></Panel></div> : !view || !controls ? <Panel title="Opening your room"><p role="status">{props.status === 'refused' ? props.reason?.message ?? 'This room could not be opened. Return to Rooms and try another.' : 'Connecting to the game server…'}</p></Panel> : <>
      {isLocalhost(view.joinUrl) && <aside className="host-warning" role="alert">Guests are being sent to localhost. Open Settings and choose a LAN address so their phones can join.</aside>}
      <nav className="host-nav" aria-label="Host panels">
        {([['show', 'Run show', Clapperboard], ['roster', 'Roster', Users], ['settings', 'Settings', SlidersHorizontal], ['questions', 'Questions', ListChecks], ['recovery', 'Recovery', LifeBuoy]] as const).map(([key, label, Icon]) =>
          <Button variant="secondary" aria-label={label} aria-current={panel === key ? 'page' : undefined} key={key} onClick={() => setPanel(key)}>
            <Icon aria-hidden="true" size={20}/>{key === 'show' ? 'Show' : label}
          </Button>)}
      </nav>
      {panel === 'show' && <><PlayPanel controls={controls} countdown={props.countdown}/>{view.phase === 'lobby' && <div className="host-lobby"><Panel title="Invite"><JoinQRCode publicBaseUrl={view.joinUrl.replace(/\/play\/[^/]+\/?$/, '')} roomCode={view.roomCode}/><p>{view.players.length} guests · {view.teams.length} teams · {view.registrationOpen ? 'Registration open' : 'Registration locked'}</p><Button variant="secondary" onClick={() => setPanel('roster')} aria-label="Manage the roster">Roster</Button></Panel><NetworkSettings controls={controls} network={props.network}/></div>}</>}
      {panel === 'roster' && <RosterPanel controls={controls}/>}
      {panel === 'settings' && <SettingsPanel key={view.roomCode} controls={controls} network={props.network}/>}
      {panel === 'questions' && <QuestionsPanel controls={controls} initialIssues={props.initialImportIssues ?? []}/>}
      {panel === 'recovery' && <RecoveryPanel controls={controls} initialScoreDialog={props.initialScoreDialog ?? false}/>}
    </>}
    <ConfirmDialog open={confirmation !== null} title={confirmation?.title ?? ''} confirmLabel={confirmation?.label ?? 'Confirm'} destructive={confirmation?.destructive ?? true} onCancel={() => setConfirmation(null)} onConfirm={async () => { if (!confirmation) return; await confirmation.action(); setConfirmation(null); }}>{confirmation?.description}</ConfirmDialog>
  </main></ShowTheme>;
}
