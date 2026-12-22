import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { roomCodeSchema } from '../../../shared/src/protocol';
import type { HostNetworkResponse, RoomSummary } from '../../../shared/src/rest';
import { createRestClient, credentials, useCountdown, useHostSession, type RestClient } from '../core';
import { HostScreen } from './screen';
import { errorMessage, type HostScreenProps } from './model';
export { HostScreen } from './screen';
export type { HostScreenProps } from './model';

const selectedRoomKey = 'christmas-price-party:host:selected-room';
function savedRoom(): string | null {
  try { const parsed = roomCodeSchema.safeParse(localStorage.getItem(selectedRoomKey)); return parsed.success ? parsed.data : null; } catch { return null; }
}
const emptyCountdown = { remainingMs: 0, seconds: 0, progress: 0, urgent: false, paused: false };
type SharedProps = Omit<HostScreenProps, 'view' | 'status' | 'countdown' | 'send' | 'api'>;
function ConnectedRoom({ shared, api, roomCode }: { shared: SharedProps; api: RestClient; roomCode: string }) {
  const session = useHostSession(roomCode, { rest: api });
  const active = session.view?.activeQuestion;
  const countdown = useCountdown(active?.timer ?? null, session.clock, { key: `${active?.id}:${active?.attempt}:${session.connectionEpoch}`, live: session.status === 'live' });
  return <HostScreen {...shared} api={api} view={session.view} status={session.status} countdown={countdown} send={session.send} reason={session.reason} storageWarning={session.storageWarning} pendingCount={session.pendingCount}/>;
}
export default function HostPage() {
  useSyncExternalStore(credentials.subscribe, credentials.getRevision, credentials.getRevision);
  const signedIn = !!credentials.getHostToken();
  const api = useMemo(() => createRestClient(), []);
  const [selectedRoom, setSelectedRoom] = useState<string | null>(savedRoom);
  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [network, setNetwork] = useState<HostNetworkResponse | null>(null);
  const [loading, setLoading] = useState(false); const [error, setError] = useState<string | null>(null);
  const [storageWarning, setStorageWarning] = useState<string | null>(null);
  useEffect(() => {
    if (!signedIn) return;
    let alive = true; setLoading(true); setError(null);
    void Promise.allSettled([api.listRooms(), api.network()]).then(([listed, detected]) => {
      if (!alive) return;
      if (listed.status === 'fulfilled') setRooms(listed.value.rooms); else setError(errorMessage(listed.reason));
      if (detected.status === 'fulfilled') setNetwork(detected.value); else setError(errorMessage(detected.reason));
      setLoading(false);
    });
    return () => { alive = false; };
  }, [signedIn, api, selectedRoom]);
  function selectRoom(code: string | null) {
    setSelectedRoom(code); setError(null);
    try { if (code) localStorage.setItem(selectedRoomKey, code); else localStorage.removeItem(selectedRoomKey); }
    catch { setStorageWarning('This browser cannot remember your selected room. Your room is safe; reopen it from the rooms list after a refresh.'); }
  }
  const shared: SharedProps = {
    signedIn, rooms, network, selectedRoom, loading, error,
    storageWarning: storageWarning ?? credentials.warning,
    onLogin: async password => { await api.login(password); },
    onSelectRoom: selectRoom,
    onCreateRoom: async () => { const result = await api.createRoom(); selectRoom(result.roomCode); },
    onRefreshRooms: async () => { const [listed, detected] = await Promise.all([api.listRooms(), api.network()]); setRooms(listed.rooms); setNetwork(detected); setError(null); },
  };
  if (selectedRoom) return <ConnectedRoom key={selectedRoom} shared={shared} api={api} roomCode={selectedRoom}/>;
  return <HostScreen {...shared} api={api} view={null} status="live" countdown={emptyCountdown} send={async () => ({ ok: false, error: { code: 'INVALID_STATE', message: 'Open a room first.' } })}/>;
}
