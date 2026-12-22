import { useEffect, useRef, useState } from 'react';
import type { SoundCue } from '../../../shared/src/constants';
import type { TimerState } from '../../../shared/src/results';

export class ServerClock {
  private offset = 0;
  private initialized = false;
  private synced = false;
  private samples: { offset: number; rtt: number }[] = [];
  constructor(private readonly localNow: () => number = Date.now) {}
  get offsetMs() { return this.offset; }
  get ready() { return this.initialized; }
  now = () => this.localNow() + this.offset;
  /** Snapshots seed the estimate; round-trip syncs take precedence once available. */
  observeSnapshot(serverNow: number, receivedAt = this.localNow()) {
    if (!Number.isFinite(serverNow) || this.synced) return;
    const sample = serverNow - receivedAt;
    this.offset = this.initialized ? this.offset * 0.9 + sample * 0.1 : sample;
    this.initialized = true;
  }
  observeSync(serverNow: number, sentAt: number, receivedAt = this.localNow()) {
    const rtt = receivedAt - sentAt;
    if (!Number.isFinite(serverNow) || !Number.isFinite(rtt) || rtt < 0 || rtt > 10_000) return;
    this.samples.push({ offset: serverNow - (sentAt + receivedAt) / 2, rtt });
    this.samples = this.samples.slice(-8);
    // Prefer the three least delayed pings and take their median to reject a delayed tab callback.
    const best = [...this.samples].sort((a, b) => a.rtt - b.rtt).slice(0, 3).map(sample => sample.offset).sort((a, b) => a - b);
    const estimate = best[Math.floor(best.length / 2)]!;
    this.offset = this.synced ? this.offset + (estimate - this.offset) * 0.2 : estimate;
    this.initialized = true; this.synced = true;
  }
}
export function remainingTime(timer: TimerState | null, serverNow: number): number {
  if (!timer || timer.status === 'expired') return 0;
  if (timer.status === 'idle') return Math.max(0, timer.durationMs);
  if (timer.status === 'paused') return Math.max(0, timer.remainingMs);
  return Math.max(0, timer.deadlineAt - serverNow);
}
/** Backward clock corrections never add time; a changed server deadline/paused value may explicitly add time. */
export class CountdownTracker {
  private signature = '';
  private last = Infinity;
  sample(timer: TimerState | null, serverNow: number, key = '') {
    const signature = `${key}:${timer?.status}:${timer?.durationMs}:${timer && 'deadlineAt' in timer ? timer.deadlineAt : timer && 'remainingMs' in timer ? timer.remainingMs : ''}`;
    const raw = remainingTime(timer, serverNow);
    const result = signature === this.signature ? Math.min(this.last, raw) : raw;
    this.signature = signature; this.last = result; return result;
  }
}
export interface CountdownOptions { key?: string; live?: boolean; onCue?: (cue: SoundCue) => void }
export interface CountdownValue { remainingMs: number; seconds: number; progress: number; urgent: boolean; paused: boolean }
export function useCountdown(timer: TimerState | null, clock: ServerClock, options: CountdownOptions = {}): CountdownValue {
  const tracker = useRef(new CountdownTracker());
  const [, render] = useState(0);
  const remainingMs = tracker.current.sample(timer, clock.now(), options.key);
  const seconds = Math.ceil(remainingMs / 1000);
  const cue = useRef(options.onCue); cue.current = options.onCue;
  const sound = useRef<{ key: string; second: number; running: boolean; finalPlayed: boolean } | null>(null);
  const live = options.live ?? true;
  useEffect(() => {
    const key = options.key ?? '';
    const previous = sound.current;
    const running = live && timer?.status === 'running' && document.visibilityState !== 'hidden';
    let finalPlayed = previous?.key === key ? previous.finalPlayed : false;
    if (previous?.key === key && previous.running && running && seconds < previous.second && seconds > 0) {
      cue.current?.('countdown_tick');
      if (seconds <= 5 && !finalPlayed) { cue.current?.('final_five'); finalPlayed = true; }
    }
    sound.current = { key, second: seconds, running, finalPlayed };
  }, [seconds, timer?.status, live, options.key]);
  useEffect(() => {
    if (timer?.status !== 'running') return;
    const refresh = () => { render(value => value + 1); };
    const visible = () => { if (sound.current) sound.current.running = false; refresh(); };
    const interval = setInterval(refresh, 100);
    document.addEventListener('visibilitychange', visible);
    window.addEventListener('pageshow', visible);
    return () => { clearInterval(interval); document.removeEventListener('visibilitychange', visible); window.removeEventListener('pageshow', visible); };
  }, [timer?.status]);
  return { remainingMs, seconds, progress: timer && timer.durationMs > 0 ? Math.min(1, remainingMs / timer.durationMs) : 0, urgent: remainingMs > 0 && remainingMs <= 5000, paused: timer?.status === 'paused' };
}
