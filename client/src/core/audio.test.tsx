import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createAudioEngine, deriveSoundCues, useDisplayAudio } from './audio';
import { SOUND_CUES, type QuestionStage } from '../../../shared/src/constants';
import type { DisplayView } from '../../../shared/src/views';
import { ServerClock } from './clock';
import { displayView, question, TEST_NOW } from './testing/fakes';
import { FakeAudioContext } from './testing/audio';

function at(stage: QuestionStage, version: number): DisplayView { return displayView({ phase: 'question', version, activeQuestion: question(stage) }); }
function final(step: NonNullable<DisplayView['final']>['step'], version: number): DisplayView { return displayView({ phase: 'final', version, final: { step, awards: [], stats: { questionsPlayed: 1, bidsPlaced: 1, exactBids: 0, overbids: 0, closestBids: [], biggestOverbids: [], higherLower: { correct: 0, submitted: 0, possible: 0, accuracy: null } } } }); }
describe('state-derived audio', () => {
  it.each<[QuestionStage, QuestionStage, string[]]>([['preview', 'presenting', []], ['presenting', 'bidding', []], ['bidding', 'closed', []], ['closed', 'bids_revealed', []], ['bids_revealed', 'price_reveal', ['price_reveal']], ['price_reveal', 'results', []], ['closed', 'bidding', []], ['bids_revealed', 'bidding', []], ['results', 'preview', []]])('%s → %s', (before, after, cues) => expect(deriveSoundCues(at(before, 1), at(after, 2))).toEqual(cues));
  it('covers round/game intros, leaderboard, every final step and game end', () => {
    const intro = displayView({ phase: 'round_intro', version: 2, round: { id: 'round1', name: 'Round', number: 1 } }); expect(deriveSoundCues(displayView(), intro)).toEqual(['intro']);
    expect(deriveSoundCues(intro, at('preview', 3))).toEqual([]); expect(deriveSoundCues(at('results', 3), displayView({ phase: 'leaderboard', version: 4 }))).toEqual(['leaderboard']);
    expect(deriveSoundCues(at('results', 4), final('intro', 5))).toEqual(['intro']);
    expect(deriveSoundCues(final('intro', 5), final('third', 6))).toEqual(['winner']); expect(deriveSoundCues(final('third', 6), final('second', 7))).toEqual(['winner']); expect(deriveSoundCues(final('second', 7), final('first', 8))).toEqual(['winner']); expect(deriveSoundCues(final('first', 8), final('awards', 9))).toEqual([]); expect(deriveSoundCues(final('awards', 9), final('standings', 10))).toEqual(['leaderboard']); expect(deriveSoundCues(final('standings', 10), displayView({ phase: 'ended', version: 11 }))).toEqual([]);
  });
  it('derives player joins, new locks and each partial price reveal, without duplicates', () => {
    const joined = displayView({ version: 2, players: [{ id: 'p', name: 'Guest', teamId: null, isBot: false }] }); expect(deriveSoundCues(displayView(), joined)).toEqual(['player_joined']);
    const locked = at('bidding', 2); if (locked.activeQuestion?.stage === 'bidding') locked.activeQuestion.lockedTeamIds = ['team-1']; expect(deriveSoundCues(at('bidding', 1), locked)).toEqual(['bid_locked']); expect(deriveSoundCues(locked, { ...locked, version: 3 })).toEqual([]);
    const partial = at('price_reveal', 2); if (partial.activeQuestion?.stage !== 'price_reveal') throw Error('fixture'); partial.activeQuestion.revealedPrices = { totalRevealed: false, items: [] };
    expect(deriveSoundCues(at('bids_revealed', 1), partial)).toEqual(['price_reveal']);
    const item = structuredClone(partial); item.version++; if (item.activeQuestion?.stage !== 'price_reveal') throw Error('fixture'); item.activeQuestion.revealedPrices.items.push({ productId: 'p', unitPriceCents: 100, quantity: 1, subtotalCents: 100 });
    expect(deriveSoundCues(partial, item)).toEqual(['price_reveal']); expect(deriveSoundCues(item, { ...item, version: 4 })).toEqual([]);
    const total = structuredClone(item); total.version = 5; if (total.activeQuestion?.stage !== 'price_reveal') throw Error('fixture'); total.activeQuestion.revealedPrices = { ...total.activeQuestion.revealedPrices, totalRevealed: true, actualTotalCents: 100, higherLowerAnswer: null }; expect(deriveSoundCues(item, total)).toEqual(['price_reveal']);
  });
  it.each([['exact', 'exact_price_jackpot'], ['qualifying', 'correct'], ['correct', 'correct'], ['over', 'overbid'], ['incorrect', null], ['missing', null]] as const)('scores %s once', (outcome, cue) => {
    const next = at('results', 2); if (next.activeQuestion?.stage !== 'results') throw Error('fixture'); next.activeQuestion.results = [{ teamId: 't', points: 50, rank: 1, outcome, differenceCents: 0 }];
    expect(deriveSoundCues(at('price_reveal', 1), next)).toEqual(cue ? [cue] : []); expect(deriveSoundCues(next, { ...next, version: 3 })).toEqual([]);
  });
  it('uses the all-over cue and keeps reconnects, stale/repeated views and resets silent', () => {
    const allOver = at('bids_revealed', 2); if (allOver.activeQuestion?.stage === 'bids_revealed') allOver.activeQuestion.allOver = true; expect(deriveSoundCues(at('closed', 1), allOver)).toEqual(['overbid']);
    const next = at('price_reveal', 10); expect(deriveSoundCues(null, next)).toEqual([]); expect(deriveSoundCues(at('preview', 1), next, { reconnected: true })).toEqual([]); expect(deriveSoundCues(next, next)).toEqual([]); expect(deriveSoundCues(next, at('bidding', 5))).toEqual([]); expect(deriveSoundCues(next, displayView({ version: 11 }))).toEqual([]);
  });
  it('integrates state settings, suppresses reconnect replay and returns the server-corrected countdown', () => {
    const engine = createAudioEngine(); const play = vi.spyOn(engine, 'play'); const muted = vi.spyOn(engine, 'setMuted'); const clock = new ServerClock(() => TEST_NOW); clock.observeSnapshot(TEST_NOW);
    const hook = renderHook(({ view, epoch }) => useDisplayAudio({ view, status: 'live', connectionEpoch: epoch, clock }, engine), { initialProps: { view: at('bidding', 1), epoch: 1 } });
    expect(hook.result.current.seconds).toBe(30); expect(play).not.toHaveBeenCalled(); hook.rerender({ view: at('price_reveal', 2), epoch: 1 }); expect(play).toHaveBeenCalledWith('price_reveal'); play.mockClear();
    hook.rerender({ view: final('first', 10), epoch: 2 }); expect(play).not.toHaveBeenCalled(); expect(muted).toHaveBeenCalledWith(false); hook.unmount();
  });
});
describe('synthesized cues', () => {
  it.each(SOUND_CUES)('%s schedules audible, bounded output through the destination and releases its voices', async cue => {
    const context = new FakeAudioContext();
    const engine = createAudioEngine({ createContext: context.createContext });
    try {
      expect(await engine.unlock()).toBe(true);
      const master = context.gains[0]!;
      expect(master.connect).toHaveBeenCalledExactlyOnceWith(context.destination);
      const [masterGain, gainTime, smoothing] = master.gain.setTargetAtTime.mock.calls[0]!;
      expect(masterGain).toBeGreaterThan(.01);
      expect(masterGain).toBeLessThanOrEqual(1);
      expect(gainTime).toBe(context.currentTime);
      expect(smoothing).toBeGreaterThan(0);
      expect(smoothing).toBeLessThanOrEqual(.05);

      engine.play(cue);
      expect(context.oscillators.length).toBeGreaterThan(0);
      expect(context.oscillators.length).toBeLessThanOrEqual(32);
      const notes: { start: number; stop: number; peak: number }[] = [];
      for (const voice of context.oscillators) {
        expect(voice.start).toHaveBeenCalledOnce();
        expect(voice.stop).toHaveBeenCalledOnce();
        const [start] = voice.start.mock.calls[0]!;
        const [stop] = voice.stop.mock.calls[0]!;
        expect(stop).toBeTypeOf('number');
        expect(start).toBeGreaterThanOrEqual(context.currentTime);
        expect(stop! - start).toBeGreaterThanOrEqual(.03);
        expect(stop! - start).toBeLessThanOrEqual(2);
        expect(voice.frequency.setValueAtTime).toHaveBeenCalledOnce();
        const [frequency, frequencyTime] = voice.frequency.setValueAtTime.mock.calls[0]!;
        expect(frequency).toBeGreaterThanOrEqual(20);
        expect(frequency).toBeLessThanOrEqual(20_000);
        expect(frequencyTime).toBe(start);
        expect(['sine', 'triangle', 'square', 'sawtooth']).toContain(voice.type);

        const envelope = context.gains[context.oscillators.indexOf(voice) + 1]!;
        expect(voice.connect).toHaveBeenCalledExactlyOnceWith(envelope);
        expect(envelope.connect).toHaveBeenCalledExactlyOnceWith(master);
        expect(envelope.gain.setValueAtTime).toHaveBeenCalledExactlyOnceWith(0, start);
        expect(envelope.gain.linearRampToValueAtTime).toHaveBeenCalledOnce();
        expect(envelope.gain.exponentialRampToValueAtTime).toHaveBeenCalledOnce();
        const [peak, attackEnd] = envelope.gain.linearRampToValueAtTime.mock.calls[0]!;
        const [tail, decayEnd] = envelope.gain.exponentialRampToValueAtTime.mock.calls[0]!;
        expect(peak * masterGain).toBeGreaterThanOrEqual(.01);
        expect(peak).toBeLessThanOrEqual(1);
        expect(attackEnd - start).toBeGreaterThan(0);
        expect(attackEnd - start).toBeLessThanOrEqual(.05);
        expect(tail).toBeGreaterThan(0);
        expect(tail).toBeLessThanOrEqual(.005);
        expect(decayEnd - attackEnd).toBeGreaterThanOrEqual(.02);
        expect(decayEnd).toBeLessThanOrEqual(stop!);
        expect(stop! - decayEnd).toBeLessThanOrEqual(.1);
        notes.push({ start, stop: stop!, peak: peak * masterGain });

        expect(voice.onended).toBeTypeOf('function');
        voice.onended!();
        expect(voice.disconnect).toHaveBeenCalledOnce();
        expect(envelope.disconnect).toHaveBeenCalledOnce();
      }
      expect(Math.min(...notes.map(note => note.start))).toBe(context.currentTime);
      const duration = Math.max(...notes.map(note => note.stop)) - context.currentTime;
      expect(duration).toBeGreaterThanOrEqual(.03);
      expect(duration).toBeLessThanOrEqual(3);
      // Even simultaneous peaks must stay below clipping at the master output.
      for (const { start } of notes) {
        const overlappingPeak = notes.filter(note => note.start <= start && note.stop > start).reduce((sum, note) => sum + note.peak, 0);
        expect(overlappingPeak).toBeLessThanOrEqual(1);
      }
      const count = context.oscillators.length;
      engine.play(cue);
      expect(context.oscillators).toHaveLength(count * 2);
    } finally { await engine.close(); }
  });
  it('stays silent before and during unlock, while suspended, and after closing without replaying dropped cues', async () => {
    const context = new FakeAudioContext();
    const engine = createAudioEngine({ createContext: context.createContext });
    SOUND_CUES.forEach(engine.play);
    expect(context.createContext).not.toHaveBeenCalled();
    let resume!: () => void;
    context.resume.mockImplementationOnce(() => new Promise<void>(resolve => { resume = () => { context.state = 'running'; resolve(); }; }));
    const unlocking = engine.unlock();
    SOUND_CUES.forEach(engine.play);
    expect(context.createOscillator).not.toHaveBeenCalled();
    resume();
    expect(await unlocking).toBe(true);
    expect(context.createOscillator).not.toHaveBeenCalled();
    context.state = 'suspended';
    SOUND_CUES.forEach(engine.play);
    expect(engine.isUnlocked).toBe(false);
    expect(await engine.unlock()).toBe(true);
    expect(context.createOscillator).not.toHaveBeenCalled();
    engine.play('countdown_tick');
    expect(context.createOscillator).toHaveBeenCalledOnce();
    await engine.close();
    SOUND_CUES.forEach(engine.play);
    expect(context.createOscillator).toHaveBeenCalledOnce();
    expect(context.close).toHaveBeenCalledOnce();
  });
  it.each(SOUND_CUES)('%s respects initial volume, live volume changes and mute without queuing', async cue => {
    const context = new FakeAudioContext();
    const engine = createAudioEngine({ createContext: context.createContext, volume: .5, muted: true });
    try {
      await engine.unlock();
      const gain = context.gains[0]!.gain.setTargetAtTime;
      expect(gain).toHaveBeenLastCalledWith(0, context.currentTime, expect.any(Number));
      engine.play(cue);
      expect(context.createOscillator).not.toHaveBeenCalled();
      engine.setMuted(false);
      const initialGain = gain.mock.lastCall![0];
      expect(initialGain).toBeGreaterThan(0);
      expect(context.createOscillator).not.toHaveBeenCalled();
      engine.play(cue);
      const count = context.oscillators.length;
      expect(count).toBeGreaterThan(0);
      context.currentTime += .01;
      engine.setVolume(.25);
      expect(gain.mock.lastCall![0]).toBeCloseTo(initialGain / 2);
      expect(gain.mock.lastCall![1]).toBe(context.currentTime);
      engine.setMuted(true);
      expect(gain.mock.lastCall![0]).toBe(0);
      engine.play(cue);
      engine.setVolume(.75);
      expect(gain.mock.lastCall![0]).toBe(0);
      engine.setMuted(false);
      expect(gain.mock.lastCall![0]).toBeCloseTo(initialGain * 1.5);
      for (const value of [0, -1, NaN, Infinity]) {
        engine.setVolume(value);
        expect(gain.mock.lastCall![0]).toBe(0);
        engine.play(cue);
      }
      expect(context.oscillators).toHaveLength(count);
      engine.setVolume(5);
      expect(gain.mock.lastCall![0]).toBeCloseTo(initialGain * 2);
      expect(context.oscillators).toHaveLength(count);
      engine.play(cue);
      expect(context.oscillators).toHaveLength(count * 2);
    } finally { await engine.close(); }
  });
  it('drops cues before a gesture unlock, synthesizes every cue and honors mute/volume without queuing', async () => {
    const oscillator = () => ({ type: 'sine', frequency: { setValueAtTime: vi.fn() }, connect: vi.fn(), disconnect: vi.fn(), start: vi.fn(), stop: vi.fn(), onended: null });
    const gain = () => ({ gain: { setTargetAtTime: vi.fn(), setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() }, connect: vi.fn(), disconnect: vi.fn() });
    const context = { state: 'running', currentTime: 0, destination: {}, resume: vi.fn(async () => {}), close: vi.fn(async () => {}), createGain: vi.fn(gain), createOscillator: vi.fn(oscillator) };
    const factory = vi.fn(() => context as unknown as AudioContext); const engine = createAudioEngine({ createContext: factory });
    SOUND_CUES.forEach(engine.play); expect(factory).not.toHaveBeenCalled(); expect(await engine.unlock()).toBe(true); expect(context.createOscillator).not.toHaveBeenCalled();
    for (const cue of SOUND_CUES) { const before = context.createOscillator.mock.calls.length; engine.play(cue); expect(context.createOscillator.mock.calls.length).toBeGreaterThan(before); for (const item of context.createOscillator.mock.results) { const voice = item.value as { onended: (() => void) | null }; voice.onended?.(); } }
    const count = context.createOscillator.mock.calls.length; engine.setMuted(true); engine.play('winner'); engine.setMuted(false); engine.setVolume(0); engine.play('winner'); expect(context.createOscillator).toHaveBeenCalledTimes(count);
    engine.setVolume(5); expect(context.createGain.mock.results[0]!.value.gain.setTargetAtTime).toHaveBeenLastCalledWith(.18, 0, .015); await engine.close(); expect(engine.isUnlocked).toBe(false);
  });
  it('handles unsupported or denied audio gracefully and can retry an unlock', async () => {
    const engine = createAudioEngine({ createContext: () => { throw new Error('unsupported'); } }); await expect(engine.unlock()).resolves.toBe(false); expect(() => engine.play('intro')).not.toThrow();
  });
});
