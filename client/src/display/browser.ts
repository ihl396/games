import { useEffect, useState } from 'react';
import type { Notice } from '../../../shared/src';

const reloadPage = () => window.location.reload();
export function useDisplayReload(subscribe: (listener: (notice: Notice) => void) => () => void, reload = reloadPage) {
  useEffect(() => subscribe(notice => {
    if (notice.event.type === 'display.reload') reload();
  }), [subscribe, reload]);
}

/** Browser conveniences are optional; a denied wake lock never interrupts the show. */
export function useDisplayBrowser() {
  const [idle, setIdle] = useState(false);
  const [fullscreen, setFullscreen] = useState(() => !!document.fullscreenElement);
  const [browserMessage, setBrowserMessage] = useState<string | null>(null);
  useEffect(() => {
    let idleTimer: ReturnType<typeof setTimeout>;
    const active = () => { setIdle(false); clearTimeout(idleTimer); idleTimer = setTimeout(() => setIdle(true), 4000); };
    const changed = () => { setFullscreen(!!document.fullscreenElement); active(); };
    active();
    document.addEventListener('pointermove', active);
    document.addEventListener('pointerdown', active);
    document.addEventListener('keydown', active);
    document.addEventListener('fullscreenchange', changed);
    return () => {
      clearTimeout(idleTimer);
      document.removeEventListener('pointermove', active);
      document.removeEventListener('pointerdown', active);
      document.removeEventListener('keydown', active);
      document.removeEventListener('fullscreenchange', changed);
    };
  }, []);
  useEffect(() => {
    if (!('wakeLock' in navigator)) return;
    let stopped = false;
    let requesting = false;
    let lock: WakeLockSentinel | null = null;
    const acquire = async () => {
      if (stopped || requesting || document.visibilityState === 'hidden' || (lock && !lock.released)) return;
      requesting = true;
      try {
        const next = await navigator.wakeLock.request('screen');
        if (stopped) await next.release(); else lock = next;
      } catch { /* The browser may deny this optional capability on LAN HTTP. */ }
      finally { requesting = false; }
    };
    void acquire();
    document.addEventListener('visibilitychange', acquire);
    return () => { stopped = true; document.removeEventListener('visibilitychange', acquire); void lock?.release().catch(() => undefined); };
  }, []);
  const toggleFullscreen = async () => {
    setBrowserMessage(null);
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen();
      else setBrowserMessage('Use your browser’s fullscreen option to fill the TV.');
    } catch { setBrowserMessage('Fullscreen was unavailable. Use your browser’s fullscreen option.'); }
  };
  return { idle, fullscreen, browserMessage, toggleFullscreen };
}
