import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DisplayView } from '../../../shared/src';
import type { ConnectionStatus } from '../core';
import DisplayPage from './index';
import { displayStateCatalogue } from './catalogue';

const harness = vi.hoisted(() => ({
  view: null as DisplayView | null, status: 'live' as ConnectionStatus, epoch: 1, now: 1_800_000_000_000,
  engine: { play: vi.fn(), setDisplay: vi.fn(), finalFive: vi.fn(), setVolume: vi.fn(), setMuted: vi.fn(), unlock: vi.fn(async () => true), close: vi.fn(async () => undefined) },
}));
vi.mock('../core', async importOriginal => {
  const actual = await importOriginal<typeof import('../core')>();
  const clock = new actual.ServerClock(() => harness.now);
  const subscribeNotices = () => () => undefined;
  return { ...actual, createAudioEngine: () => harness.engine, useDisplaySession: () => ({ view: harness.view, status: harness.status, reason: null, connectionEpoch: harness.epoch, clock, subscribeNotices }) };
});
function snapshot(name: string, version = 1) {
  const source = displayStateCatalogue.find(entry => entry.name === name)?.props.view;
  if (!source) throw new Error(name);
  return { ...structuredClone(source), version };
}
function RouteDisplay() { return <MemoryRouter initialEntries={['/display/XMAS24']}><Routes><Route path="/display/:roomCode" element={<DisplayPage/>}/></Routes></MemoryRouter>; }
beforeEach(() => { vi.clearAllMocks(); harness.status = 'live'; harness.epoch = 1; harness.now = 1_800_000_000_000; });
afterEach(() => vi.useRealTimers());

describe('the thin display route', () => {
  it('unlocks once, follows host audio settings, and suppresses past cues on mount and reconnect', async () => {
    harness.view = snapshot('single / price_reveal');
    const { rerender, unmount } = render(<RouteDisplay/>);
    expect(harness.engine.play).not.toHaveBeenCalled();
    expect(harness.engine.setVolume).toHaveBeenLastCalledWith(.8);
    expect(harness.engine.setMuted).toHaveBeenLastCalledWith(false);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Tap to enable sound' })));
    expect(harness.engine.unlock).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: 'Tap to enable sound' })).not.toBeInTheDocument();
    harness.view = snapshot('single / results', 2);
    rerender(<RouteDisplay/>);
    expect(harness.engine.play).toHaveBeenLastCalledWith('exact_price_jackpot');
    harness.engine.play.mockClear();
    harness.status = 'reconnecting'; rerender(<RouteDisplay/>);
    harness.status = 'live'; harness.epoch = 2;
    harness.view = snapshot('final / first', 9);
    harness.view.settings.audio = { muted: true, volume: .25 };
    rerender(<RouteDisplay/>);
    expect(harness.engine.play).not.toHaveBeenCalled();
    expect(harness.engine.setVolume).toHaveBeenLastCalledWith(.25);
    expect(harness.engine.setMuted).toHaveBeenLastCalledWith(true);
    unmount(); expect(harness.engine.close).toHaveBeenCalledOnce();
  });
  it('takes countdown ticks and the final-five cue from the one shared countdown', () => {
    vi.useFakeTimers();
    harness.view = snapshot('single / bidding');
    if (harness.view.activeQuestion?.stage === 'bidding') harness.view.activeQuestion.timer = { status: 'running', durationMs: 30000, deadlineAt: harness.now + 6000 };
    const { rerender } = render(<RouteDisplay/>);
    expect(screen.getByRole('timer')).toHaveAccessibleName('6 seconds');
    expect(harness.engine.play).not.toHaveBeenCalled();
    harness.now += 1000; act(() => vi.advanceTimersByTime(100));
    expect(screen.getByRole('timer')).toHaveAccessibleName('5 seconds');
    expect(harness.engine.play.mock.calls.map(([cue]) => cue)).toEqual(['countdown_tick', 'final_five']);
    expect(harness.engine.finalFive).toHaveBeenCalledOnce();
    harness.status = 'reconnecting'; rerender(<RouteDisplay/>);
    harness.now += 2000; act(() => vi.advanceTimersByTime(100));
    harness.status = 'live'; harness.epoch++; rerender(<RouteDisplay/>);
    expect(harness.engine.play).toHaveBeenCalledTimes(2);
  });
});
