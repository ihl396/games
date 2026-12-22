import { CircleCheck, CircleAlert, LockKeyhole, LockKeyholeOpen, Volume2, VolumeX } from 'lucide-react';
import type { HostView } from '../../../shared/src/views';
import { isLocalhost } from './settings';

function Status({ ready }: { ready: boolean }) {
  const Icon = ready ? CircleCheck : CircleAlert;
  return <Icon role="img" aria-label={ready ? 'Ready' : 'Check'} size={20}/>;
}

export function Preflight({ view }: { view: HostView }) {
  const local = isLocalhost(view.joinUrl);
  const populated = view.teams.filter(team => team.memberIds.length > 0).length;
  const captains = view.teams.filter(team => team.captainId && team.memberIds.includes(team.captainId) && view.players.some(player => player.id === team.captainId && player.connected)).length;
  const audio = view.settings.audio;
  const silent = (audio.music === false || audio.musicVolume === 0) &&
    (audio.announcer === false || audio.announcerVolume === 0) && (audio.effects === false || audio.effectsVolume === 0);
  const Sound = audio.muted || !audio.volume || silent ? VolumeX : Volume2;
  const Registration = view.registrationOpen ? LockKeyholeOpen : LockKeyhole;
  return <section className="host-preflight" aria-label="Pre-flight checklist">
    <ul>
      <li><Status ready={!local}/>{local ? <span>Choose a LAN address in Settings.</span> : <a href={view.joinUrl} target="_blank" rel="noreferrer">{view.joinUrl}</a>}</li>
      <li><Status ready={populated >= 2}/><span>{populated} {populated === 1 ? 'team' : 'teams'} with players{populated < 2 && ' · minimum 2'}</span></li>
      <li><Status ready={view.teams.length > 0 && captains === view.teams.length}/><span>{captains}/{view.teams.length} captains online{captains < view.teams.length && ' · Check Roster'}</span></li>
      <li><Registration size={20} aria-hidden="true"/><span>Registration {view.registrationOpen ? 'open' : 'locked'}</span></li>
      <li><Sound size={20} aria-hidden="true"/><span>{audio.muted ? 'Unmute TV sound in Settings.' : audio.volume === 0
        ? 'Raise TV volume in Settings.' : silent ? 'All tracks silent · Check Settings' : 'Enable sound on the TV.'}</span></li>
    </ul>
  </section>;
}
