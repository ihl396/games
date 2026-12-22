import { Check, Clock3, Trophy, Gift, Radio, Volume2, Save, LockKeyhole } from 'lucide-react';
import { Mixer } from './mixer';
import { useState } from 'react';
import { gameSettingsPatchSchema, type GameSettings, type GameSettingsPatch } from '../../../shared/src/settings';
import type { HostNetworkResponse } from '../../../shared/src/rest';
import { Button, Input, Panel } from '../core';
import { Select } from './fields';
import { legal, placeLabel, type HostControls } from './model';

export function NetworkSettings({ controls: c, network }: { controls: HostControls; network: HostNetworkResponse | null }) {
  const [address, setAddress] = useState(c.view.settings.publicBaseUrl ?? network?.publicBaseUrl ?? '');
  const local = isLocalhost(c.view.joinUrl);
  return <Panel title={<><Radio aria-hidden="true"/> Guest link</>}><p className="host-break">{c.view.joinUrl}</p>{local && <p role="alert" className="host-warning">Choose a LAN address so guests can join.</p>}
    <form className="host-stack" onSubmit={event => { event.preventDefault(); c.attempt({ type: 'settings.update', patch: { publicBaseUrl: address.trim() || null } }); }}><Select label="Detected LAN addresses" value={network?.lanBaseUrls.includes(address) ? address : ''} disabled={c.disabled || !legal(c, 'settings.update')} onChange={event => setAddress(event.target.value)}><option value="">Choose an address</option>{network?.lanBaseUrls.map(url => <option key={url} value={url}>{url}</option>)}</Select><Input label="Public base address" type="url" value={address} hint="Blank uses the default address." onChange={event => setAddress(event.target.value)}/><Button type="submit" variant="secondary" disabled={c.disabled || !legal(c, 'settings.update')} aria-label="Use this join address">Apply</Button></form>
  </Panel>;
}
export function isLocalhost(address: string) { try { return ['localhost', '127.0.0.1', '[::1]', '0.0.0.0'].includes(new URL(address).hostname.toLowerCase()); } catch { return false; } }
export function SettingsPanel({ controls: c, network }: { controls: HostControls; network: HostNetworkResponse | null }) {
  const [draft, setDraft] = useState<GameSettings>(() => structuredClone(c.view.settings));
  const [issues, setIssues] = useState<string[]>([]);
  const [dirty, setDirty] = useState<Set<keyof GameSettings>>(new Set());
  const lobby = c.view.phase === 'lobby'; const disabled = c.disabled || !legal(c, 'settings.update');
  function update<K extends keyof GameSettings>(key: K, value: GameSettings[K]) { setDraft(current => ({ ...current, [key]: value })); setDirty(current => new Set(current).add(key)); }
  return <div className="host-settings"><form id="host-settings" onSubmit={event => {
    event.preventDefault(); const patch: GameSettingsPatch = Object.fromEntries([...dirty].filter(key => lobby || !['maxTeams', 'teamCapacity', 'scoring'].includes(key)).map(key => [key, draft[key]]));
    const result = gameSettingsPatchSchema.safeParse(patch); if (!result.success) { setIssues(result.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`)); return; }
    setIssues([]); void c.execute({ type: 'settings.update', patch: result.data }).then(() => setDirty(new Set())).catch(() => {});
  }}>
    <div className="settings-bar">
      <h2>Settings</h2>
      <Button type="submit" aria-label="Save settings" disabled={disabled || dirty.size === 0}>
        {dirty.size ? <><Save size={18} aria-hidden="true"/>Save</> : <><Check size={18} aria-hidden="true"/>Saved</>}
      </Button>
    </div>
    {issues.length > 0 && <div role="alert"><ul>{issues.map(issue => <li key={issue}>{issue}</li>)}</ul></div>}
    <div className="settings-grid">
      <Panel className="settings-audio" title={<><Volume2 aria-hidden="true"/>TV sound</>}>
        <Mixer disabled={disabled} audio={draft.audio} onChange={audio => update('audio', audio)}/>
      </Panel>
      <Panel className="settings-timers" title={<><Clock3 aria-hidden="true"/>Timers <small>seconds</small></>}>
        <fieldset disabled={disabled} className="host-fields">
          {(Object.keys(draft.timersSeconds) as (keyof GameSettings['timersSeconds'])[]).map(key => {
            const [name, full] = ({ single: ['Single','Mystery product'], cart: ['Cart','Shopping cart'], higherLower: ['Higher/lower','Higher or lower'], showcase: ['Showcase','Showcase'], tiebreaker: ['Tiebreak','Tiebreaker'] } as const)[key];
            return <Input key={key} label={name} aria-label={full + ' · seconds'} type="number" min={1} max={3600} required value={draft.timersSeconds[key]}
              onChange={event => update('timersSeconds', { ...draft.timersSeconds, [key]: Number(event.target.value) })}/>;
          })}
          {([['extendSeconds', 'Extend', 'Extend by · seconds'], ['reopenSeconds', 'Reopen', 'Reopen for · seconds'], ['bidGraceMs', 'Grace (ms)', 'Late tap allowance · milliseconds']] as const).map(([key, name, full]) =>
            <Input key={key} label={name} aria-label={full} type="number" min={key === 'bidGraceMs' ? 0 : 1} max={key === 'bidGraceMs' ? 5000 : 3600} required value={draft[key]} onChange={event => update(key, Number(event.target.value))}/>)}
        </fieldset>
      </Panel>
      <Panel className="settings-scores" title={<><Trophy aria-hidden="true"/>Teams &amp; scoring
        {!lobby && <small title="Scoring is locked because the game has started"><LockKeyhole size={14} aria-hidden="true"/>Locked</small>}</>}>
        <fieldset disabled={disabled || !lobby} className="host-fields">
          <Input label="Teams" aria-label="Maximum teams" type="number" min={2} max={10} required value={draft.maxTeams} onChange={event => update('maxTeams', Number(event.target.value))}/>
          <Input label="Players per team" type="number" min={1} max={8} required value={draft.teamCapacity} onChange={event => update('teamCapacity', Number(event.target.value))}/>
          <Input label="Higher/lower" aria-label="Correct higher or lower answer" type="number" min={0} max={1000000} required value={draft.scoring.higherLowerCorrect} onChange={event => update('scoring', { ...draft.scoring, higherLowerCorrect: Number(event.target.value) })}/>
        </fieldset>
        <fieldset disabled={disabled || !lobby} className="score-table">
          {(['Standard', 'Showcase'] as const).map(title => {
            const kind = title === 'Standard' ? 'standard' : 'showcase';
            const values = draft.scoring[kind];
            return <div key={kind}>
              <h3>{title}</h3>
              <Input label="Exact" aria-label={title + ' exact bid'} type="number" min={0} max={1000000} required value={values.exact}
                onChange={event => update('scoring', { ...draft.scoring, [kind]: { ...values, exact: Number(event.target.value) } })}/>
              {values.places.map((points, index) => <Input key={index} label={placeLabel(index + 1)} aria-label={title + ' ' + placeLabel(index + 1) + ' place'} type="number" min={0} max={1000000} required value={points} onChange={event => {
                const places = [...values.places] as [number, number, number];
                places[index] = Number(event.target.value);
                update('scoring', { ...draft.scoring, [kind]: { ...values, places } });
              }}/>)}
            </div>;
          })}
        </fieldset>
      </Panel>
      <Panel className="settings-prizes" title={<><Gift aria-hidden="true"/>Prizes</>}>
        <fieldset disabled={disabled} className="host-fields">{draft.prizes.map((prize, index) =>
          <Input key={prize.place} label={placeLabel(prize.place)} aria-label={placeLabel(prize.place) + ' place prize'} required maxLength={120} value={prize.name} onChange={event => {
            const prizes = structuredClone(draft.prizes);
            prizes[index]!.name = event.target.value;
            update('prizes', prizes);
          }}/>)}</fieldset>
      </Panel>
    </div>
    {[...dirty].some(key => key !== 'audio') &&
      <Button type="submit" className="save-changes" disabled={disabled} aria-label="Save changes"><Save size={18} aria-hidden="true"/>Save</Button>}
  </form>
  <NetworkSettings controls={c} network={network}/>
  </div>;
}
