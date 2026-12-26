import type { DisplayView } from '../../../shared/src/views';
import { canFinishAnnouncement } from '../../../shared/src/announcement';
import { dialogue } from '../../../shared/src/dialogue';
import { createRestClient } from './rest';
import clips from './sounds/announcer.json';

const voiceUrl = new URL('./sounds/announcer.mp3', import.meta.url).href;
const musicUrl = new URL('./sounds/christmas.mp3', import.meta.url).href;
type Line = keyof typeof clips;
type Announcement = Line | { text: string };
const bids = ['open', 'bid', 'guess'] as const;

/** Only public transitions can trigger an announcement. Never read a host answer. */
export function announcement(previous: DisplayView | null, next: DisplayView): Announcement | null {
  if (!previous || previous.roomCode !== next.roomCode || previous.version >= next.version) return null;
  const changed = previous.phase !== next.phase;
  const text = dialogue(next);
  if (text && (changed || previous.activeQuestion?.id !== next.activeQuestion?.id ||
      previous.activeQuestion?.attempt !== next.activeQuestion?.attempt || dialogue(previous) !== text)) return { text };
  if (next.phase === 'round_intro' && (changed || previous.round?.id !== next.round?.id)) return next.round?.id ?? null;
  if (next.phase === 'ended' && changed) return 'ended';
  if (next.phase === 'leaderboard' && changed) return 'standings';
  if (next.phase === 'final' && next.final && (changed || previous.final?.step !== next.final.step)) {
    if (next.final.step === 'intro') return 'final';
    return next.final.step === 'awards' || next.final.step === 'standings' ? next.final.step : null;
  }

  const q = next.activeQuestion;
  if (next.phase !== 'question' || !q) return null;
  const last = previous.activeQuestion;
  const before = !changed && last?.id === q.id && last.attempt === q.attempt ? last : null;
  if (q.stage === 'preview' && q.type === 'tiebreaker' && !before) return 'tie';
  if (q.stage === 'bidding') {
    if (before?.stage === 'bidding') {
      if (q.timer.status === 'paused' && before.timer.status !== 'paused') return 'pause';
      if (q.timer.status === 'running' && before.timer.status === 'paused') return 'resume';
      return null;
    }
    if (before?.stage === 'closed') return 'reopen';
    if (q.attempt === 2) return 'rebid';
    if (q.type === 'cart' || q.type === 'showcase') return q.type;
    if (q.type === 'higher_lower') return 'choose';
    return bids[(q.questionNumber - 1) % bids.length] ?? 'open';
  }
  if (before?.stage === q.stage) return null;
  if (q.stage === 'closed') return 'closed';
  if (q.stage === 'bids_revealed' && q.allOver) return 'over';
  return null;
}

interface Call {
  view: DisplayView;
  text: string;
  request: AbortController;
  // undefined while loading, null if no recording was available.
  clip?: AudioBuffer | null;
}

/** One voice at a time. The winning bid can load while the price is playing. */
export class Soundtrack {
  private readonly music: GainNode;
  private readonly voice: GainNode;
  private readonly controller = new AbortController();
  private loop: AudioBufferSourceNode | null = null;
  private speaking: AudioBufferSourceNode | null = null;
  private readonly rest = createRestClient();
  private current: Call | null = null;
  private afterPrice: Call | null = null;
  private utterance: SpeechSynthesisUtterance | null = null;
  private lines: AudioBuffer | null = null;
  private view: DisplayView | null;
  private voiceVolume = 0;
  private musicVolume = 0;

  constructor(private readonly context: AudioContext, initial: DisplayView) {
    this.view = initial;
    // Browsers can populate this list asynchronously after the first lookup.
    window.speechSynthesis?.getVoices();
    this.music = context.createGain();
    this.voice = context.createGain();
    this.music.gain.value = this.voice.gain.value = 0;
    this.music.connect(context.destination);
    this.voice.connect(context.destination);
    this.load(musicUrl, buffer => {
      this.loop = context.createBufferSource();
      this.loop.buffer = buffer;
      this.loop.loop = true;
      this.loop.connect(this.music);
      this.loop.start();
    });
    this.load(voiceUrl, buffer => {
      this.lines = buffer;
      if (initial.phase === 'lobby' && this.view?.phase === 'lobby' && this.view.roomCode === initial.roomCode) this.say('welcome');
    });
  }

  private async load(url: string, ready: (buffer: AudioBuffer) => void) {
    const { signal } = this.controller;
    try {
      const response = await fetch(url, { signal });
      if (!response.ok) return;
      const decoded = await this.context.decodeAudioData(await response.arrayBuffer());
      if (!signal.aborted) ready(decoded);
    } catch { /* Each track can fail independently. The synthesized cues still work. */ }
  }

  update(view: DisplayView | null, master: number) {
    const previous = this.view;
    this.view = view;
    const audio = view?.settings.audio;
    this.voiceVolume = !audio || audio.announcer === false ? 0 : master * (audio.announcerVolume ?? 1);
    this.musicVolume = !audio || audio.music === false ? 0 : master * (audio.musicVolume ?? 1);
    this.voice.gain.setTargetAtTime(this.voiceVolume, this.context.currentTime, .015);
    if (!this.voiceVolume || view?.roomCode !== previous?.roomCode ||
        (view?.phase === 'question' && view.activeQuestion?.stage === 'preview' && previous?.activeQuestion?.stage !== 'preview') ||
        (this.current && view && (view.phase === 'lobby' || (view.phase === 'leaderboard' && !view.activeQuestion)))) {
      this.stopLine();
      return;
    }
    if (this.utterance) this.utterance.volume = this.voiceVolume;
    this.mix();
  }

  private mix() {
    const view = this.view;
    const level = !view || view.phase === 'ended' ? 0 : view.phase === 'question' ? .32 : .48;
    const duck = this.speaking || this.utterance;
    const target = level * this.musicVolume * (duck ? .3 : 1);
    this.music.gain.setTargetAtTime(target, this.context.currentTime, duck || !target ? .02 : .14);
  }

  say(line: Announcement) {
    if (!this.view || !this.voiceVolume ||
        this.context.state !== 'running' || this.controller.signal.aborted) return;
    // A quick click to open bidding or show standings should not cut off the item or winner.
    if ((this.speaking || this.current) && typeof line === 'string' &&
        ['open', 'bid', 'guess', 'cart', 'showcase', 'choose', 'five', 'standings'].includes(line)) return;
    if (typeof line === 'string') {
      this.stopLine();
      if (this.lines) this.play(this.lines, clips[line]);
      return;
    }
    const call: Call = { view: this.view, text: line.text, request: new AbortController() };
    if (this.current?.view.activeQuestion?.stage === 'price_reveal' &&
        this.view.activeQuestion?.stage === 'results' &&
        canFinishAnnouncement(this.current.view, this.view, this.current.text)) {
      this.afterPrice?.request.abort();
      this.afterPrice = call;
    } else {
      this.stopLine();
      this.current = call;
    }
    void this.describe(call);
  }

  private async describe(call: Call) {
    const { view, text, request } = call;
    const timeout = setTimeout(() => request.abort(), 11_000);
    try {
      let data = await this.rest.announcement(view.roomCode, view.version, request.signal);
      // An unrelated update (e.g. mixer settings) can beat the HTTP request to the server.
      const latest = this.view;
      if (!data && !request.signal.aborted && latest && latest.version > view.version &&
          dialogue(latest) === text && canFinishAnnouncement(view, latest, text)) {
        data = await this.rest.announcement(view.roomCode, latest.version, request.signal);
      }
      call.clip = data && !request.signal.aborted ? await this.context.decodeAudioData(data) : null;
    } catch { call.clip = null; }
    finally { clearTimeout(timeout); }
    if (this.current === call) this.startCall(call);
  }

  private startCall(call: Call) {
    if (call.clip === undefined) return;
    if (!this.view || this.context.state !== 'running' || !canFinishAnnouncement(call.view, this.view, call.text)) {
      this.finishLine();
    } else if (call.clip) this.play(call.clip);
    else this.readLocally(call.text);
  }

  private finishLine() {
    this.current = this.afterPrice;
    this.afterPrice = null;
    this.mix();
    if (this.current) this.startCall(this.current);
  }

  private readLocally(text: string) {
    const synth = window.speechSynthesis;
    if (!synth || !window.SpeechSynthesisUtterance) return this.finishLine();
    // Never switch to a basic desktop voice or send team names to an online voice.
    const voices = synth.getVoices().filter(v => v.localService && /^en[-_]/i.test(v.lang)
      && /enhanced|premium|natural|neural|\bsiri\b/i.test(v.name));
    const score = (v: SpeechSynthesisVoice) => (/en[-_]US/i.test(v.lang) ? 2 : 0) + Number(v.default);
    const voice = voices.sort((a, b) => score(b) - score(a))[0];
    if (!voice) return this.finishLine();
    const speech = new SpeechSynthesisUtterance(text);
    speech.voice = voice;
    speech.lang = voice.lang;
    speech.volume = this.voiceVolume;
    speech.onend = speech.onerror = () => {
      if (this.utterance === speech) { this.utterance = null; this.finishLine(); }
    };
    this.utterance = speech;
    this.mix();
    try { synth.speak(speech); } catch { this.utterance = null; this.finishLine(); }
  }

  private play(buffer: AudioBuffer, clip?: { start: number; duration: number }) {
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.voice);
    this.speaking = source;
    source.onended = () => {
      source.disconnect();
      if (this.speaking === source) { this.speaking = null; this.finishLine(); }
    };
    this.mix();
    if (clip) source.start(this.context.currentTime + .03, clip.start, clip.duration);
    else source.start(this.context.currentTime + .03);
  }

  private stopLine() {
    this.current?.request.abort();
    this.afterPrice?.request.abort();
    this.current = this.afterPrice = null;
    const source = this.speaking;
    this.speaking = null;
    source?.stop();
    if (this.utterance) {
      this.utterance = null;
      window.speechSynthesis.cancel();
    }
    this.mix();
  }

  close() {
    this.controller.abort();
    this.stopLine();
    this.loop?.stop();
    this.loop?.disconnect();
    this.music.disconnect();
    this.voice.disconnect();
  }
}
