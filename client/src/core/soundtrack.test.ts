import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAudioEngine } from './audio';
import { announcement } from './soundtrack';
import { FakeAudioContext } from './testing/audio';
import { displayView, question } from './testing/fakes';
import type { QuestionStage } from '../../../shared/src/constants';
import type { DisplayView } from '../../../shared/src/views';

function at(stage: QuestionStage, version: number) {
  return displayView({ phase: 'question', version, activeQuestion: question(stage) });
}

function rehearsal(request: (signal: AbortSignal) => Promise<Response>) {
  const audio = new FakeAudioContext();
  const sources: { start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn>; loop: boolean; onended?: () => void }[] = [];
  const createBufferSource = () => {
    const node = { start: vi.fn(), stop: vi.fn(), connect: vi.fn(), disconnect: vi.fn(), loop: false };
    sources.push(node);
    return node;
  };
  Object.assign(audio, { createBufferSource, decodeAudioData: vi.fn().mockResolvedValue({}) });
  const fetch = vi.fn(async (url: string, init: RequestInit) => url.includes('/announcement?')
    ? request(init.signal!) : new Response('local soundtrack'));
  vi.stubGlobal('fetch', fetch);
  const engine = createAudioEngine({ createContext: audio.createContext });
  return { audio, engine, sources, fetch };
}

afterEach(() => vi.unstubAllGlobals());

describe('the TV announcer', () => {
  it('only speaks a new public cue once, including when an answer follows partial prices', () => {
    const intro = at('presenting', 2);
    expect(announcement(at('preview', 1), intro)).toMatchObject({ text: expect.stringContaining('Workshop Lamp') });
    expect(announcement(null, intro)).toBeNull();
    expect(announcement(intro, { ...intro, version: 3 })).toBeNull();
    expect(announcement(intro, at('bidding', 1))).toBeNull();
    const partial = at('price_reveal', 5);
    if (partial.activeQuestion?.stage !== 'price_reveal') throw Error('fixture');
    partial.activeQuestion.revealedPrices = { totalRevealed: false, items: [] };
    expect(announcement(at('bids_revealed', 4), partial)).toBeNull();
    const price = at('price_reveal', 6);
    expect(announcement(partial, price)).toEqual({ text: 'The actual price is ten dollars!' });
    expect(announcement(price, at('price_reveal', 7))).toBeNull();
  });

  it('disables effects independently of music and speech, and master mute stops a spoken clip', async () => {
    const { engine, audio, sources, fetch } = rehearsal(async () => new Response('current voice'));
    const before = at('preview', 1);
    const intro = at('presenting', 2);
    intro.settings.audio.effects = false;
    engine.setDisplay(null, before);
    expect(fetch).not.toHaveBeenCalled();
    await engine.unlock();
    engine.setDisplay(before, intro);
    engine.play('intro');
    expect(audio.oscillators).toHaveLength(0);
    await vi.waitFor(() => expect(sources).toHaveLength(2));
    expect(sources[1]?.start).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledWith('/api/rooms/ABC234/announcement?version=2', expect.anything());
    engine.setMuted(true);
    expect(sources[1]?.stop).toHaveBeenCalledOnce();
    engine.setMuted(false);
    const bid = at('bidding', 3);
    bid.settings.audio.announcer = false;
    engine.setDisplay(intro, bid);
    engine.play('bid_locked');
    expect(audio.oscillators.length).toBeGreaterThan(0);
    expect(sources).toHaveLength(2);
    await engine.close();
  });

  it('adjusts the live mix without restarting clips and restores the new music level after speech', async () => {
    const { engine, audio, sources, fetch } = rehearsal(async () => new Response('spoken item'));
    const before = at('preview', 1);
    engine.setDisplay(null, before);
    await engine.unlock();
    const mix = () => audio.gains.slice(0, 3).map(gain => gain.gain.setTargetAtTime.mock.lastCall![0]);
    // With legacy settings the master drives effects, background music and the announcer.
    expect(mix()).toEqual([.8 * .18, .8 * .32, .8]);
    const intro = at('presenting', 2);
    engine.setDisplay(before, intro);
    await vi.waitFor(() => expect(sources).toHaveLength(2));
    const spoken = sources.find(source => !source.loop)!;
    expect(mix()[1]).toBeCloseTo(.8 * .32 * .3);
    const adjusted = at('presenting', 3);
    Object.assign(adjusted.settings.audio, { musicVolume: .25, announcerVolume: .75, effectsVolume: .5 });
    engine.setDisplay(intro, adjusted);
    expect(mix()).toEqual([.8 * .5 * .18, .8 * .25 * .32 * .3, .8 * .75]);
    engine.setVolume(.5);
    expect(mix()).toEqual([.5 * .5 * .18, .5 * .25 * .32 * .3, .5 * .75]);
    expect(spoken.stop).not.toHaveBeenCalled();
    spoken.onended!();
    expect(mix()[1]).toBeCloseTo(.5 * .25 * .32);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(sources).toHaveLength(2);
    for (const source of sources) expect(source.start).toHaveBeenCalledOnce();
    await engine.close();
  });

  it('treats zero track levels as silent, cancels speech and releases ducking without a replay', async () => {
    const { engine, audio, sources, fetch } = rehearsal(async () => new Response('spoken price'));
    const quiet = at('presenting', 2);
    Object.assign(quiet.settings.audio, { musicVolume: 0, announcerVolume: 0, effectsVolume: 0 });
    await engine.unlock();
    engine.setDisplay(at('preview', 1), quiet);
    await vi.waitFor(() => expect(sources).toHaveLength(1));
    expect(sources[0]!.loop).toBe(true);
    engine.play('intro');
    expect(audio.oscillators).toHaveLength(0);
    expect(audio.gains.map(gain => gain.gain.setTargetAtTime.mock.lastCall![0])).toEqual([0, 0, 0]);
    const restored = at('presenting', 3);
    engine.setDisplay(quiet, restored);
    expect(fetch).toHaveBeenCalledTimes(2);
    const price = at('price_reveal', 4);
    engine.setDisplay(restored, price);
    await vi.waitFor(() => expect(sources).toHaveLength(2));
    const noVoice = at('price_reveal', 5);
    noVoice.settings.audio.announcerVolume = 0;
    engine.setDisplay(price, noVoice);
    expect(sources[1]!.stop).toHaveBeenCalledOnce();
    expect(audio.gains[1]!.gain.setTargetAtTime.mock.lastCall![0]).toBeCloseTo(.8 * .32);
    engine.setDisplay(noVoice, at('price_reveal', 6));
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(sources[0]!.start).toHaveBeenCalledOnce();
    await engine.close();
  });

  it.each(['disconnect', 'mute', 'stop speech', 'zero voice volume', 'new question'])('drops a delayed response after %s', async reason => {
    let resolve!: (response: Response) => void;
    const pending = new Promise<Response>(done => { resolve = done; });
    const request = vi.fn((_signal: AbortSignal) => pending);
    const { engine, sources } = rehearsal(request);
    await engine.unlock();
    const price = at('price_reveal', 2);
    engine.setDisplay(at('bids_revealed', 1), price);
    expect(request).toHaveBeenCalledOnce();
    if (reason === 'mute') engine.setMuted(true);
    if (reason === 'disconnect') engine.setDisplay(null, null);
    if (reason === 'stop speech' || reason === 'zero voice volume') {
      const next = at('price_reveal', 3);
      if (reason === 'stop speech') next.settings.audio.announcer = false;
      else next.settings.audio.announcerVolume = 0;
      engine.setDisplay(price, next);
    }
    if (reason === 'new question') engine.setDisplay(price, at('preview', 3));
    expect(request.mock.calls[0]![0].aborted).toBe(true);
    resolve(new Response('obsolete voice'));
    await vi.waitFor(() => expect(sources).toHaveLength(1));
    await engine.close();
  });

  it('prefers an enhanced on-device fallback voice and cancels it on disconnect', async () => {
    const local = { localService: true, name: 'English Enhanced', lang: 'en-US' };
    const speech = {
      getVoices: () => [{ ...local, name: 'Online', localService: false }, local],
      speak: vi.fn(), cancel: vi.fn(),
    };
    vi.stubGlobal('speechSynthesis', speech);
    vi.stubGlobal('SpeechSynthesisUtterance', class { constructor(readonly text: string) {} });
    const { engine } = rehearsal(async () => new Response(null, { status: 204 }));
    await engine.unlock();
    const result: DisplayView = at('results', 3);
    result.settings.audio.announcerVolume = .25;
    engine.setDisplay(at('price_reveal', 2), result);
    await vi.waitFor(() => expect(speech.speak).toHaveBeenCalledWith(expect.objectContaining({
      text: 'No winning bid this time.', voice: local, volume: .2,
    })));
    engine.setVolume(.4);
    expect(speech.speak).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ volume: .1 }));
    engine.setDisplay(null, null);
    expect(speech.cancel).toHaveBeenCalledOnce();
    await engine.close();
  });
});
