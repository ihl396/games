import type { CSSProperties } from 'react';
import { Bell, Mic, Music, SlidersHorizontal, Volume, Volume2, VolumeX } from 'lucide-react';
import type { GameSettings } from '../../../shared/src/settings';

type Audio = GameSettings['audio'];
const channels = [
  { name: 'Master', icon: SlidersHorizontal, volume: 'volume', toggle: 'muted', label: 'Mute TV sound' },
  { name: 'Music', icon: Music, volume: 'musicVolume', toggle: 'music', label: 'Christmas music' },
  { name: 'Voice', icon: Mic, volume: 'announcerVolume', toggle: 'announcer', label: 'Spoken cues' },
  { name: 'Effects', icon: Bell, volume: 'effectsVolume', toggle: 'effects', label: 'Sound effects' },
] as const;

export function Mixer({ audio, onChange, disabled }: {
  audio: Audio; onChange: (value: Audio) => void; disabled: boolean;
}) {
  return <fieldset className="host-mixer" aria-label="TV sound" disabled={disabled}>
    {channels.map(({ name, icon: Icon, volume, toggle, label }) => {
      const percent = Math.round((audio[volume] ?? 1) * 100);
      const master = toggle === 'muted';
      const muted = master ? audio.muted : audio[toggle] === false;
      const Speaker = muted ? VolumeX : percent ? Volume2 : Volume;
      return <div className="host-channel" key={name} data-muted={muted || audio.muted}>
        <label htmlFor={volume}><Icon aria-hidden="true" size={19}/>{name}</label>
        <input id={volume} type="range" min="0" max="100" step="1" aria-label={name + ' volume'}
          aria-valuetext={percent + '%'} value={percent} style={{ '--level': percent + '%' } as CSSProperties}
          onChange={event => onChange({ ...audio, [volume]: Number(event.target.value) / 100 })}/>
        <output htmlFor={volume}>{percent}%</output>
        <label className="channel-switch" title={`${muted ? 'Unmute' : 'Mute'} ${master ? 'all' : name.toLowerCase()}`}>
          <input type="checkbox" aria-label={label} checked={master ? muted : !muted}
            onChange={event => onChange({ ...audio, [toggle]: event.target.checked })}/>
          <Speaker size={20} aria-hidden="true"/>
        </label>
      </div>;
    })}
  </fieldset>;
}
