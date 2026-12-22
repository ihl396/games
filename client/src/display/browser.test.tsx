import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useDisplayBrowser } from './browser';
import { catalogueCountdown } from './catalogue';
import { DisplayScreen } from './screen';

function fullscreen(element: Element | null) {
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: element });
}

afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(document, 'fullscreenElement');
});

describe('fullscreen display controls', () => {
  it('recognizes a page that was already fullscreen when mounted', () => {
    fullscreen(document.documentElement);
    const { result } = renderHook(useDisplayBrowser);
    expect(result.current.fullscreen).toBe(true);
    render(<DisplayScreen view={null} status="connecting" countdown={catalogueCountdown}/>);
    expect(screen.queryByRole('button', { name: /fullscreen/i })).not.toBeInTheDocument();
  });

  it('hides the fullscreen button when idle despite focus or pending sound, and while fullscreen', () => {
    vi.useFakeTimers();
    fullscreen(null);
    render(<DisplayScreen view={null} status="connecting" countdown={catalogueCountdown} soundReady={false}/>);
    act(() => screen.getByRole('button', { name: 'Fullscreen' }).focus());
    act(() => vi.advanceTimersByTime(4000));
    expect(screen.queryByRole('button', { name: /fullscreen/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tap to enable sound' })).toBeInTheDocument();

    fireEvent.pointerMove(document);
    expect(screen.getByRole('button', { name: 'Fullscreen' })).toBeInTheDocument();
    fullscreen(document.documentElement);
    fireEvent(document, new Event('fullscreenchange'));
    expect(screen.queryByRole('button', { name: /fullscreen/i })).not.toBeInTheDocument();
    fullscreen(null);
    fireEvent(document, new Event('fullscreenchange'));
    expect(screen.getByRole('button', { name: 'Fullscreen' })).toBeInTheDocument();
  });
});
