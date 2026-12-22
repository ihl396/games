import { useEffect, useRef } from 'react';
import type { DisplayView } from '../../../shared/src/views';
import type { SoundCue } from '../../../shared/src/constants';
import { useCountdown, type ServerClock } from './clock';
import type { ConnectionStatus } from './session';
import { announcement, Soundtrack } from './soundtrack';

/** Each original motif is [frequency Hz, start seconds, length seconds]. No recordings or downloads. */
const MOTIFS: Record<SoundCue, readonly (readonly [number, number, number])[]> = {
  intro: [[392, 0, .12], [523.25, .14, .12], [659.25, .28, .18], [783.99, .48, .35]],
  player_joined: [[659.25, 0, .1], [987.77, .12, .18]],
  countdown_tick: [[880, 0, .045]],
  final_five: [[523.25, 0, .1], [523.25, .15, .1], [783.99, .3, .2]],
  bid_locked: [[392, 0, .08], [587.33, .09, .16]],
  correct: [[523.25, 0, .12], [659.25, .12, .12], [783.99, .24, .25]],
  overbid: [[311.13, 0, .17], [233.08, .18, .25]],
  price_reveal: [[261.63, 0, .09], [392, .1, .09], [523.25, .2, .09], [1046.5, .3, .3]],
  exact_price_jackpot: [[523.25, 0, .1], [659.25, .12, .1], [783.99, .24, .1], [1046.5, .36, .15], [1318.51, .54, .4]],
  leaderboard: [[349.23, 0, .12], [440, .15, .12], [523.25, .3, .3]],
  winner: [[392, 0, .15], [523.25, .18, .15], [659.25, .36, .15], [783.99, .54, .2], [1046.5, .8, .5]],
};
export interface AudioEngineOptions { createContext?: () => AudioContext; volume?: number; muted?: boolean }
function boundedVolume(value: number) { return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0; }
export class AudioEngine {
  private context: AudioContext | null = null;
  private effectsGain: GainNode | null = null;
  private soundtrack: Soundtrack | null = null;
  private display: DisplayView | null = null;
  private unlocked = false;
  private volume: number;
  private muted: boolean;
  private voices = new Set<OscillatorNode>();
  constructor(private readonly options: AudioEngineOptions = {}) { this.volume = boundedVolume(options.volume ?? .8); this.muted = options.muted ?? false; }
  get isUnlocked() { return this.unlocked && this.context?.state === 'running'; }
  /** Call directly in a tap/click handler. A failed unlock can be retried with another gesture. */
  unlock = async (): Promise<boolean> => {
    try {
      if (!this.context || this.context.state === 'closed') {
        this.soundtrack?.close();
        this.soundtrack = null;
        this.context = this.options.createContext?.() ?? new AudioContext();
        this.effectsGain = this.context.createGain(); this.effectsGain.connect(this.context.destination); this.applyVolume();
      }
      await this.context.resume(); this.unlocked = this.context.state === 'running';
      this.updateMix();
      return this.unlocked;
    } catch { this.unlocked = false; return false; }
  };
  setVolume = (value: number) => { this.volume = boundedVolume(value); this.applyVolume(); };
  setMuted = (muted: boolean) => { this.muted = muted; this.applyVolume(); };
  private get effectsVolume() {
    const audio = this.display?.settings.audio;
    return this.muted || audio?.effects === false ? 0 : this.volume * (audio?.effectsVolume ?? 1);
  }
  private applyVolume() {
    if (this.effectsGain && this.context) this.effectsGain.gain.setTargetAtTime(this.effectsVolume * .18, this.context.currentTime, .015);
    this.soundtrack?.update(this.display, this.muted ? 0 : this.volume);
  }
  private updateMix() {
    if (this.display && this.isUnlocked && this.context) this.soundtrack ??= new Soundtrack(this.context, this.display);
    this.applyVolume();
  }
  setDisplay(previous: DisplayView | null, view: DisplayView | null) {
    this.display = view;
    this.updateMix();
    const line = view && announcement(previous, view);
    if (line) this.soundtrack?.say(line);
  }
  finalFive() { this.soundtrack?.say('five'); }
  play = (cue: SoundCue) => {
    if (!this.isUnlocked || !this.effectsVolume || !this.context || !this.effectsGain) return;
    const context = this.context;
    for (const [frequency, delay, length] of MOTIFS[cue]) {
      if (this.voices.size >= 32) break;
      const oscillator = context.createOscillator();
      const envelope = context.createGain();
      const start = context.currentTime + delay;
      oscillator.type = cue === 'overbid' ? 'triangle' : 'sine'; oscillator.frequency.setValueAtTime(frequency, start);
      envelope.gain.setValueAtTime(0, start); envelope.gain.linearRampToValueAtTime(.8, start + .008); envelope.gain.exponentialRampToValueAtTime(.001, start + length);
      oscillator.connect(envelope); envelope.connect(this.effectsGain);
      this.voices.add(oscillator);
      oscillator.onended = () => { this.voices.delete(oscillator); oscillator.disconnect(); envelope.disconnect(); };
      oscillator.start(start); oscillator.stop(start + length + .025);
    }
  };
  close = async () => {
    this.unlocked = false;
    this.soundtrack?.close();
    this.soundtrack = null;
    this.display = null;
    for (const voice of this.voices) { voice.stop(); voice.disconnect(); }
    this.voices.clear();
    const context = this.context;
    this.context = null;
    this.effectsGain = null;
    await context?.close();
  };
}
export function createAudioEngine(options?: AudioEngineOptions) { return new AudioEngine(options); }
export function deriveSoundCues(previous: DisplayView | null, next: DisplayView, options: { reconnected?: boolean } = {}): SoundCue[] {
  if (!previous || options.reconnected || previous.roomCode !== next.roomCode || next.version <= previous.version) return [];
  const cues: SoundCue[] = [];
  if (next.players.some(player => !previous.players.some(old => old.id === player.id))) cues.push('player_joined');
  if (next.phase === 'round_intro' && (previous.phase !== 'round_intro' || previous.round?.id !== next.round?.id)) cues.push('intro');
  if (next.phase === 'leaderboard' && previous.phase !== 'leaderboard') cues.push('leaderboard');
  if (next.phase === 'final') {
    if (previous.phase !== 'final' && next.final?.step === 'intro') cues.push('intro');
    if (next.final && ['third', 'second', 'first'].includes(next.final.step) && (previous.phase !== 'final' || next.final.step !== previous.final?.step)) cues.push('winner');
    if (next.final?.step === 'standings' && previous.final?.step !== 'standings') cues.push('leaderboard');
  }
  const before = previous.activeQuestion;
  const after = next.activeQuestion;
  if (next.phase !== 'question' || !after) return cues;
  const sameAttempt = before?.id === after.id && before.attempt === after.attempt;
  if ('lockedTeamIds' in after && sameAttempt && before && 'lockedTeamIds' in before && after.lockedTeamIds.some(id => !before.lockedTeamIds.includes(id))) cues.push('bid_locked');
  if (after.stage === 'bids_revealed' && after.allOver && (!sameAttempt || before?.stage !== 'bids_revealed')) cues.push('overbid');
  if (after.stage === 'price_reveal') {
    const earlier = sameAttempt && before && 'revealedPrices' in before ? before.revealedPrices : null;
    if (!earlier || after.revealedPrices.items.length > earlier.items.length || (after.revealedPrices.totalRevealed && !earlier.totalRevealed)) cues.push('price_reveal');
  }
  if (after.stage === 'results' && (!sameAttempt || before?.stage !== 'results')) {
    if (after.results.some(result => result.outcome === 'exact')) cues.push('exact_price_jackpot');
    else if (after.results.some(result => result.outcome === 'correct' || result.outcome === 'qualifying')) cues.push('correct');
    else if (after.results.some(result => result.outcome === 'over')) cues.push('overbid');
  }
  return cues;
}
export interface DisplayAudioSession { view: DisplayView | null; status: ConnectionStatus; connectionEpoch: number; clock: ServerClock }
/** Mount once on the TV. First snapshot in each connection is a silent baseline. Returns its countdown. */
export function useDisplayAudio(session: DisplayAudioSession, engine: AudioEngine) {
  const previous = useRef<{ view: DisplayView; epoch: number } | null>(null);
  const { view, status, connectionEpoch, clock } = session;
  useEffect(() => {
    if (!view || status !== 'live') { previous.current = null; engine.setDisplay(null, null); return; }
    const baseline = previous.current?.epoch === connectionEpoch ? previous.current.view : null;
    engine.setVolume(view.settings.audio.volume); engine.setMuted(view.settings.audio.muted);
    engine.setDisplay(baseline, view);
    deriveSoundCues(baseline, view).forEach(cue => engine.play(cue));
    previous.current = { view, epoch: connectionEpoch };
  }, [view, status, connectionEpoch, engine]);
  const question = view?.activeQuestion;
  const timer = question && 'timer' in question ? question.timer : null;
  return useCountdown(timer, clock, {
    key: `${view?.roomCode}:${question?.id}:${question?.attempt}:${connectionEpoch}`, live: status === 'live',
    onCue: cue => {
      engine.play(cue);
      // A background tab or a short timer can cross the threshold with less time left.
      if (cue === 'final_five' && timer?.status === 'running' && timer.deadlineAt - clock.now() > 4000) engine.finalFive();
    },
  });
}
