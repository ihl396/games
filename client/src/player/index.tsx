import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { isRoomCode, normaliseRoomCode } from '../../../shared/src/identity';
import { REJOIN_TOKEN_QUERY_PARAM } from '../../../shared/src/rest';
import { credentials, parseRejoinToken, readAppError, useCountdown, usePlayerSession, type SessionHookOptions } from '../core';
import { PlayerScreen } from './screen';

export { PlayerScreen, type PlayerScreenProps } from './screen';

function PlayerSessionPage({ roomCode, options }: { roomCode: string; options: SessionHookOptions }) {
  const session = usePlayerSession(roomCode, options);
  const location = useLocation();
  const navigate = useNavigate();
  const rejoinToken = parseRejoinToken(location);
  const exchanges = useRef(new Map<string, Promise<unknown>>());
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const active = session.view?.activeQuestion;
  const countdown = useCountdown(active && 'timer' in active ? active.timer : null, session.clock, {
    key: `${active?.id}:${active?.attempt}:${session.connectionEpoch}`,
    live: session.status === 'live',
  });
  const rejoin = useRef(session.rejoin);
  rejoin.current = session.rejoin;
  const store = options.credentials ?? credentials;
  useEffect(() => {
    if (rejoinToken === null) return;
    // React StrictMode may run the effect twice. Exchange each one-time link only once.
    let exchange = exchanges.current.get(rejoinToken);
    if (!exchange) {
      exchange = rejoin.current({ search: location.search });
      exchanges.current.set(rejoinToken, exchange);
    }
    let current = true;
    void exchange.then(() => { if (current) setRecoveryError(null); }, (failure: unknown) => {
      if (!current) return;
      store.clearPlayer(roomCode);
      setRecoveryError(`This rejoin link couldn’t restore your place. ${readAppError(failure)?.message ?? 'It may have expired or already been used.'} Enter your name, or ask the host for a fresh link.`);
    }).finally(() => {
      if (!current) return;
      const search = new URLSearchParams(location.search);
      search.delete(REJOIN_TOKEN_QUERY_PARAM);
      void navigate({ pathname: location.pathname, search: search.toString(), hash: location.hash }, { replace: true });
    });
    return () => { current = false; };
  }, [rejoinToken, rejoin, location.pathname, location.search, location.hash, navigate, roomCode, store]);
  return <PlayerScreen roomCode={roomCode} view={session.view} status={session.status} reason={session.reason} needsCredentials={session.needsCredentials} storageWarning={session.storageWarning} pendingCount={session.pendingCount} countdown={countdown} send={session.send} join={session.join} restoring={rejoinToken !== null} recoveryError={recoveryError}/>;
}

export default function PlayerPage({ sessionOptions = {} }: { sessionOptions?: SessionHookOptions }) {
  const { roomCode = '' } = useParams();
  const room = normaliseRoomCode(roomCode.replace(/\s/gu, ''));
  if (!isRoomCode(room)) return <PlayerScreen roomCode={room} view={null} status="refused" reason={{ code: 'BAD_REQUEST', message: 'That room code does not look right. Check the six-character code on the TV.' }} needsCredentials={false} storageWarning={null} pendingCount={0} countdown={{ remainingMs: 0, seconds: 0, progress: 0, paused: false, urgent: false }} send={async () => ({ ok: false, error: { code: 'BAD_REQUEST', message: 'Enter a valid room code first.' } })} join={async () => { throw new Error('Enter a valid room code first.'); }}/>;
  return <PlayerSessionPage key={room} roomCode={room} options={sessionOptions}/>;
}
