import { useMemo, type HTMLAttributes, type ReactNode } from 'react';
import QRCodeEncoder from 'qrcode';
import { buildPlayerPageUrl } from '../../../shared/src/rest';
import { useReducedMotion, type StyleVariables } from './theme';

export function QRCode({ value, label = 'Scan to join', size = 256 }: { value: string; label?: string; size?: number }) {
  const { path, side } = useMemo(() => {
    const qr = QRCodeEncoder.create(value, { errorCorrectionLevel: 'M' });
    let path = '';
    for (let y = 0; y < qr.modules.size; y++) for (let x = 0; x < qr.modules.size; x++) if (qr.modules.get(y, x)) path += `M${x + 4} ${y + 4}h1v1h-1z`;
    return { path, side: qr.modules.size + 8 };
  }, [value]);
  return <svg className="show-qr" role="img" aria-label={label} width={size} height={size} viewBox={`0 0 ${side} ${side}`} shapeRendering="crispEdges"><title>{label}</title><rect width={side} height={side} fill="#fff"/><path d={path} fill="#151515"/></svg>;
}
export function JoinQRCode({ publicBaseUrl, roomCode, size }: { publicBaseUrl: string; roomCode: string; size?: number }) {
  const value = buildPlayerPageUrl(publicBaseUrl, roomCode);
  return <a className="show-join-qr" href={value}><QRCode value={value} {...(size === undefined ? {} : { size })}/><span>Join {roomCode.toUpperCase()}</span></a>;
}
export function Marquee({ children, className = '', ...props }: HTMLAttributes<HTMLDivElement>) {
  const reduced = useReducedMotion();
  return <div {...props} className={`show-marquee ${className}`} data-motion={reduced ? 'still' : 'twinkle'}><div className="show-marquee-bulbs" aria-hidden="true">{Array.from({ length: 24 }, (_, index) => <i key={index} style={{ '--bulb': index, ...(index < 8 ? { top: 0, left: `${4 + index * 13}%` } : index < 16 ? { bottom: 0, left: `${4 + (index - 8) * 13}%` } : index < 20 ? { left: 0, top: `${20 + (index - 16) * 20}%` } : { right: 0, top: `${20 + (index - 20) * 20}%` }) } as StyleVariables}/>)}</div><div className="show-marquee-content">{children}</div></div>;
}
export function Snowfall({ count = 28 }: { count?: number }) {
  const reduced = useReducedMotion();
  return <div className="show-snow" aria-hidden="true" data-motion={reduced ? 'still' : 'fall'}>{Array.from({ length: Math.max(0, Math.min(48, Math.floor(count))) }, (_, index) => <i key={index} style={{ left: `${(index * 37 + 11) % 100}%`, '--delay': `${-(index % 11)}s`, '--duration': `${10 + index % 7}s`, '--drift': `${index % 2 ? 35 : -35}px`, '--size': `${3 + index % 4}px`, top: reduced ? `${index * 19 % 100}%` : undefined } as StyleVariables}/>)}</div>;
}
export function Ornament({ colour = 'red', className = '' }: { colour?: 'red' | 'gold' | 'evergreen'; className?: string }) {
  return <svg className={`show-ornament ${className}`} viewBox="0 0 80 100" aria-hidden="true"><path d="M40 0v18" stroke="#D4AF37" strokeWidth="2"/><rect x="31" y="16" width="18" height="12" rx="3" fill="#D4AF37"/><circle cx="40" cy="60" r="33" fill={`var(--show-${colour},${colour === 'red' ? '#B8202E' : colour === 'gold' ? '#D4AF37' : '#102E24'})`} stroke="#D4AF37" strokeWidth="2"/><path d="m40 35 6 18 19 7-19 6-6 19-6-19-19-6 19-7Z" fill="none" stroke="#FFF6E5" strokeWidth="2"/><path d="M22 43q4-8 12-9" stroke="#FFF6E5" opacity=".6" fill="none" strokeWidth="4" strokeLinecap="round"/></svg>;
}
export function WrappedPresent({ className = '' }: { className?: string }) {
  return <svg className={`show-present ${className}`} viewBox="0 0 120 110" aria-hidden="true"><path d="M15 40h90v65H15z" fill="#B8202E"/><path d="M8 31h104v20H8z" fill="#D03643"/><path d="M51 31h18v74H51z" fill="#D4AF37"/><path d="M60 31C10 31 28-4 46 12L60 31C110 31 92-4 74 12Z" fill="none" stroke="#D4AF37" strokeWidth="7"/><path d="m24 64 7 7m10 18 7 7m30-32 7 7m8 18 7 7" stroke="#FFF6E5" strokeWidth="3"/></svg>;
}
export function Confetti({ burstKey = 0, active = true, children }: { burstKey?: string | number; active?: boolean; children?: ReactNode }) {
  const reduced = useReducedMotion();
  if (!active) return null;
  return <div key={burstKey} className="show-confetti" data-motion={reduced ? 'still' : 'burst'}><div aria-hidden="true">{Array.from({ length: reduced ? 16 : 40 }, (_, index) => <i key={index} style={{ left: `${(index * 29 + 3) % 100}%`, top: reduced ? `${index * 17 % 100}%` : undefined, '--delay': `${index % 8 * .06}s`, '--rotation': `${index * 43}deg`, '--drift': `${index % 2 ? 60 : -60}px`, background: ['#D4AF37', '#FFF6E5', '#E64B56', '#36B57A'][index % 4] } as StyleVariables}/>)}</div>{children}</div>;
}
