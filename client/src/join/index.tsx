import { ArrowRight } from 'lucide-react';
import { useState, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router-dom';
import type { AppError } from '../../../shared/src/commands';
import type { PublicRoomResponse } from '../../../shared/src/rest';
import { isRoomCode, normaliseRoomCode } from '../../../shared/src/identity';
import { Button, ConnectionBanner, Input, Marquee, ShowTheme, buildPlayerPageUrl, createRestClient, credentials, readAppError } from '../core';
import './join.css';

export interface JoinScreenProps {
  lookup: (code: string) => Promise<PublicRoomResponse>;
  continueToRoom: (code: string) => void;
  hasSession: (code: string) => boolean;
  storageWarning?: string | null;
  initialCode?: string;
  initialError?: AppError | null;
  initialRoom?: PublicRoomResponse | null;
}

export function JoinScreen({ lookup, continueToRoom, hasSession, storageWarning, initialCode = '', initialError = null, initialRoom = null }: JoinScreenProps) {
  const [code, setCode] = useState(initialCode);
  const [error, setError] = useState(initialError);
  const [room, setRoom] = useState(initialRoom);
  const [busy, setBusy] = useState(false);
  async function findRoom() {
    if (busy) return;
    const normalized = normaliseRoomCode(code.replace(/\s/gu, ''));
    setCode(normalized); setError(null); setRoom(null);
    if (!isRoomCode(normalized)) {
      setError({ code: 'BAD_REQUEST', message: 'Enter the six-character room code on the TV. Spaces and lowercase are fine.' });
      return;
    }
    setBusy(true);
    try {
      const found = await lookup(normalized);
      setRoom(found);
      if (found.registrationOpen || hasSession(found.roomCode)) continueToRoom(found.roomCode);
    } catch (failure) {
      const problem = readAppError(failure);
      setError(problem?.code === 'ROOM_NOT_FOUND' || problem?.code === 'NOT_FOUND'
        ? { ...problem, message: 'We couldn’t find that room. Check the code on the TV and try again.' }
        : problem ?? { code: 'INTERNAL', message: 'We couldn’t reach the party. Check your Wi-Fi and try again.' });
    } finally { setBusy(false); }
  }
  return <ShowTheme surface="phone" className="join-page">
    <title>The Price Is Right: Christmas Edition</title>
    <main className="join-main">
      <ConnectionBanner status="live" storageWarning={storageWarning ?? null}/>
      <Marquee><p className="show-eyebrow">The Price Is Right: Christmas Edition</p><h1 className="show-title">Come on down!</h1></Marquee>
      <form className="join-form" onSubmit={event => { event.preventDefault(); void findRoom(); }}>
        <Input label="Room code" hint="Use the code or QR on the TV." value={code} autoCapitalize="characters" autoCorrect="off" spellCheck={false} autoComplete="off" enterKeyHint="go" maxLength={32} disabled={busy} error={error?.message ?? null} onChange={event => { setCode(event.target.value); setError(null); setRoom(null); }}/>
        {room && !room.registrationOpen && <div role="status" className="join-message"><h2 className="show-title">Registration is closed</h2><p>Ask the host to open registration, then try again. Already joined on this phone? Your saved place will still work.</p></div>}
        <Button type="submit" busy={busy} aria-label={busy ? 'Finding your party' : room && !room.registrationOpen ? 'Check again' : 'Join the party'}>
          {busy ? 'Joining…' : room && !room.registrationOpen ? 'Retry' : 'Join'}<ArrowRight size={19} aria-hidden="true"/>
        </Button>
      </form>

    </main>
  </ShowTheme>;
}

export default function JoinPage() {
  const navigate = useNavigate();
  const [rest] = useState(() => createRestClient());
  useSyncExternalStore(credentials.subscribe, credentials.getRevision, credentials.getRevision);
  return <JoinScreen lookup={rest.publicRoom} hasSession={code => credentials.getPlayer(code) !== null} storageWarning={credentials.warning} continueToRoom={code => { const url = new URL(buildPlayerPageUrl(window.location.origin, code)); void navigate(url.pathname); }}/>;
}
