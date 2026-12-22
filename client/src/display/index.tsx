import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import type { DisplayView, LeaderboardEntry } from '../../../shared/src';
import { createAudioEngine, useDisplayAudio, useDisplaySession } from '../core';
import { DisplayScreen } from './screen';
import { useDisplayReload } from './browser';

export { DisplayScreen, type DisplayScreenProps } from './screen';

/** Only rankings actually seen on this display can supply movement arrows. */
export function usePreviousLeaderboard(view: DisplayView | null) {
  const last = useRef<{ room: string; entries: LeaderboardEntry[] } | null>(null);
  const inLeaderboard = useRef(false);
  const [previous, setPrevious] = useState<LeaderboardEntry[] | null>(null);
  useEffect(() => {
    if (!view) return;
    if (last.current && last.current.room !== view.roomCode) {
      last.current = null;
      inLeaderboard.current = false;
      setPrevious(null);
    }
    if (view.phase === 'leaderboard') {
      if (!inLeaderboard.current) setPrevious(last.current?.entries ?? null);
      last.current = { room: view.roomCode, entries: view.leaderboard };
    }
    inLeaderboard.current = view.phase === 'leaderboard';
  }, [view]);
  return previous;
}

function ConnectedDisplay({ roomCode }: { roomCode: string }) {
  const session = useDisplaySession(roomCode);
  const [engine] = useState(() => createAudioEngine());
  const [soundReady, setSoundReady] = useState(false);
  const countdown = useDisplayAudio(session, engine);
  const previousLeaderboard = usePreviousLeaderboard(session.view);
  useEffect(() => () => { void engine.close(); }, [engine]);
  useDisplayReload(session.subscribeNotices);
  return <DisplayScreen view={session.view} roomCode={roomCode} status={session.status}
    reason={session.reason} countdown={countdown} previousLeaderboard={previousLeaderboard}
    soundReady={soundReady} onEnableSound={async () => {
      const unlocked = await engine.unlock();
      setSoundReady(unlocked);
      return unlocked;
    }}/>;
}

export default function DisplayPage() {
  const { roomCode = '' } = useParams();
  return <ConnectedDisplay key={roomCode.toUpperCase()} roomCode={roomCode}/>;
}
