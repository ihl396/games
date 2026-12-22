import { useEffect, useRef, type ReactNode } from 'react';
import { ShowTheme } from '../core';

/** Safari keeps the layout viewport tall behind its keyboard; size the action dock to the visible area. */
export function PhoneFrame({ children }: { children: ReactNode }) {
  const frame = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const update = () => {
      if (viewport.scale !== 1) return;
      frame.current?.style.setProperty('--phone-height', `${viewport.height}px`);
      frame.current?.style.setProperty('--phone-top', `${viewport.offsetTop}px`);
      if (frame.current) frame.current.dataset.compact = String(viewport.height < 360);
    };
    update(); viewport.addEventListener('resize', update); viewport.addEventListener('scroll', update);
    return () => { viewport.removeEventListener('resize', update); viewport.removeEventListener('scroll', update); };
  }, []);
  return <div className="player-viewport" ref={frame}><ShowTheme surface="phone" className="player-screen">{children}</ShowTheme></div>;
}
