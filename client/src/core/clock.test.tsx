import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CountdownTracker, ServerClock, remainingTime, useCountdown } from './clock';
import type { TimerState } from '../../../shared/src/results';

afterEach(() => vi.useRealTimers());
describe('server time and countdown', () => {
  it('seeds from serverNow, corrects a clock minutes wrong and estimates the midpoint of sync round trips', () => {
    let local = 600_000; const clock = new ServerClock(() => local);
    clock.observeSnapshot(1000); expect(clock.offsetMs).toBe(-599000); expect(clock.now()).toBe(1000);
    local += 100; clock.observeSync(1050, 600000, local); expect(clock.now()).toBe(1100);
    clock.observeSnapshot(50); expect(clock.now()).toBe(1100);
    clock.observeSync(999999, local, local + 20000); expect(clock.now()).toBe(1100);
    const timer: TimerState = { status: 'running', durationMs: 30000, deadlineAt: 31000 }; expect(remainingTime(timer, clock.now())).toBe(29900);
  });
  it('smooths jitter and never increases displayed time within a server deadline', () => {
    const clock = new ServerClock(() => 1000); clock.observeSync(1000, 900, 1100); clock.observeSync(1050, 900, 1100); expect(clock.offsetMs).toBeGreaterThan(0); expect(clock.offsetMs).toBeLessThan(50);
    const tracker = new CountdownTracker(); const timer: TimerState = { status: 'running', durationMs: 10000, deadlineAt: 10000 };
    expect(tracker.sample(timer, 2000)).toBe(8000); expect(tracker.sample(timer, 1900)).toBe(8000); expect(tracker.sample(timer, 11000)).toBe(0); expect(tracker.sample(timer, 9900)).toBe(0);
    expect(tracker.sample({ ...timer, deadlineAt: 25000 }, 11000)).toBe(14000);
    expect(tracker.sample(timer, 2000, 'next-question')).toBe(8000);
  });
  it('freezes paused time, resumes from the new deadline and floors expired timers at zero', () => {
    expect(remainingTime({ status: 'paused', durationMs: 30000, remainingMs: 4321 }, 99999999)).toBe(4321);
    expect(remainingTime({ status: 'expired', durationMs: 30000 }, 0)).toBe(0); expect(remainingTime({ status: 'idle', durationMs: 30000 }, 0)).toBe(30000);
    expect(remainingTime({ status: 'running', durationMs: 30000, deadlineAt: 500 }, 600)).toBe(0);
  });
  it('ticks locally, emits final-five once, freezes on pause and suppresses reconnect/background catch-up audio', () => {
    vi.useFakeTimers(); vi.setSystemTime(600000); const clock = new ServerClock(); clock.observeSnapshot(0); const cue = vi.fn();
    const running: TimerState = { status: 'running', durationMs: 7000, deadlineAt: 7000 };
    const { result, rerender } = renderHook(({ timer, live, key }: { timer: TimerState; live: boolean; key: string }) => useCountdown(timer, clock, { live, key, onCue: cue }), { initialProps: { timer: running as TimerState, live: true, key: 'q1' } });
    expect(result.current.seconds).toBe(7); expect(cue).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1000)); expect(result.current.seconds).toBe(6); expect(cue).toHaveBeenCalledWith('countdown_tick');
    act(() => vi.advanceTimersByTime(1000)); expect(result.current.urgent).toBe(true); expect(cue.mock.calls.filter(call => call[0] === 'final_five')).toHaveLength(1);
    rerender({ timer: { status: 'paused', durationMs: 7000, remainingMs: 5000 }, live: true, key: 'q1' }); act(() => vi.advanceTimersByTime(20000)); expect(result.current.remainingMs).toBe(5000);
    rerender({ timer: { ...running, deadlineAt: 27000 }, live: true, key: 'q1' }); act(() => vi.advanceTimersByTime(1000)); expect(cue.mock.calls.filter(call => call[0] === 'final_five')).toHaveLength(1);
    cue.mockClear(); rerender({ timer: running, live: false, key: 'q1' }); act(() => vi.advanceTimersByTime(1000)); expect(cue).not.toHaveBeenCalled();
    rerender({ timer: { ...running, deadlineAt: 28000 }, live: true, key: 'q1:reconnected' }); expect(cue).not.toHaveBeenCalled();
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' }); act(() => document.dispatchEvent(new Event('visibilitychange'))); act(() => vi.advanceTimersByTime(1000)); expect(cue).not.toHaveBeenCalled();
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' }); act(() => document.dispatchEvent(new Event('visibilitychange'))); expect(cue).not.toHaveBeenCalled();
  });
});
