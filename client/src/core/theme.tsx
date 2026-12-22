import { createContext, useContext, useEffect, useState, type CSSProperties, type HTMLAttributes } from 'react';
import { PALETTE } from '../../../shared/src/constants';
import './core.css';

export const themeTokens = {
  colours: PALETTE,
  fonts: { display: '"Bebas Neue", sans-serif', body: 'Inter, sans-serif' },
  targetPx: 48,
  scales: { phone: 1, host: 1, tv: 2.25 },
  radiusRem: 1.25,
} as const;
export type ShowSurface = 'phone' | 'host' | 'tv';
const MotionContext = createContext<boolean | undefined>(undefined);
export function useReducedMotion(): boolean {
  const override = useContext(MotionContext);
  const [reduced, setReduced] = useState(() => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const query = matchMedia('(prefers-reduced-motion: reduce)');
    const change = () => setReduced(query.matches); change(); query.addEventListener('change', change);
    return () => query.removeEventListener('change', change);
  }, []);
  return override ?? reduced;
}
export interface ShowThemeProps extends HTMLAttributes<HTMLDivElement> { surface?: ShowSurface; reducedMotion?: boolean }
export function ShowTheme({ surface = 'phone', reducedMotion, className = '', children, ...props }: ShowThemeProps) {
  const systemReduced = useReducedMotion();
  const reduced = reducedMotion ?? systemReduced;
  return <MotionContext.Provider value={reduced}><div {...props} className={`show-theme show-${surface} ${className}`} data-reduced-motion={reduced ? 'true' : 'false'}>{children}</div></MotionContext.Provider>;
}
export type StyleVariables = CSSProperties & Record<`--${string}`, string | number>;
