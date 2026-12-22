import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type HTMLAttributes, type InputHTMLAttributes, type ReactNode } from 'react';
import type { PublicPlayer, PublicProduct, PublicTeam } from '../../../shared/src/views';
import { formatCents, parseDollarAmount } from '../../../shared/src/money';
import type { AppError } from '../../../shared/src/commands';
import { TeamIcon, CategoryIllustration } from './art';
import type { ConnectionStatus } from './session';
import { useReducedMotion } from './theme';
import type { CountdownValue } from './clock';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> { variant?: 'primary' | 'secondary' | 'danger'; busy?: boolean }
export function Button({ variant = 'primary', busy = false, className = '', disabled, children, ...props }: ButtonProps) {
  return <button type="button" {...props} disabled={disabled || busy} aria-busy={busy} className={`show-button show-button-${variant} ${className}`}>{children}{busy && <span className="show-sr"> — Working</span>}</button>;
}
export interface InputProps extends InputHTMLAttributes<HTMLInputElement> { label: string; error?: string | null; hint?: string }
export function Input({ label, error, hint, id, className = '', ...props }: InputProps) {
  const generatedId = useId(); const inputId = id ?? generatedId;
  const description = [props['aria-describedby'], hint ? `${inputId}-hint` : '', error ? `${inputId}-error` : ''].filter(Boolean).join(' ') || undefined;
  return <div className="show-field"><label htmlFor={inputId}>{label}</label><input {...props} id={inputId} aria-invalid={!!error} aria-describedby={description} className={`show-input ${className}`}/>{hint && <span id={`${inputId}-hint`} className="show-hint">{hint}</span>}{error && <span id={`${inputId}-error`} role="alert">{error}</span>}</div>;
}
export interface MoneyInputProps extends Omit<InputProps, 'value' | 'defaultValue' | 'onChange' | 'type' | 'inputMode'> { valueCents: number | null; onValueChange: (cents: number | null, raw: string) => void }
function dollarText(value: number | null) { return value === null ? '' : `${Math.floor(value / 100)}.${String(value % 100).padStart(2, '0')}`; }
export function MoneyInput({ valueCents, onValueChange, ...props }: MoneyInputProps) {
  const [raw, setRaw] = useState(() => dollarText(valueCents));
  const lastEmitted = useRef(valueCents);
  useEffect(() => { if (valueCents !== lastEmitted.current) { setRaw(dollarText(valueCents)); lastEmitted.current = valueCents; } }, [valueCents]);
  return <Input {...props} type="text" inputMode="decimal" autoComplete="off" value={raw} onChange={event => { const text = event.target.value; const cents = parseDollarAmount(text); setRaw(text); lastEmitted.current = cents; onValueChange(cents, text); }}/>;
}
export function Card({ className = '', ...props }: HTMLAttributes<HTMLDivElement>) { return <div {...props} className={`show-card ${className}`}/>; }
export function Panel({ title, children, className = '', ...props }: Omit<HTMLAttributes<HTMLElement>, 'title'> & { title?: ReactNode }) {
  return <section {...props} className={`show-panel ${className}`}>{title && <h2 className="show-title">{title}</h2>}{children}</section>;
}
export function TeamBadge({ team, compact = false }: { team: Pick<PublicTeam, 'name' | 'icon' | 'colour'>; compact?: boolean }) {
  return <span className={`show-team ${compact ? 'show-team-compact' : ''}`}><TeamIcon icon={team.icon} colour={team.colour}/><span>{team.name}</span></span>;
}
export function PlayerChip({ player, captain = false, connected }: { player: Pick<PublicPlayer, 'name' | 'isBot'>; captain?: boolean; connected?: boolean }) {
  return <span className="show-player">{player.name}{captain && <span className="show-chip-label">Captain</span>}{player.isBot && <span className="show-chip-label">Demo</span>}{connected === false && <span className="show-chip-label">Offline</span>}</span>;
}
export function ConnectionBanner({ status, reason, storageWarning }: { status: ConnectionStatus; reason?: AppError | null; storageWarning?: string | null }) {
  if (status === 'live' && !storageWarning) return null;
  const text = status === 'connecting' ? 'Connecting to the show…' : status === 'reconnecting' ? 'Reconnecting… Your place is saved. Please wait.' : status === 'refused' ? reason?.message ?? 'Unable to join this room.' : '';
  return <aside className="show-connection" role="status" aria-live="polite">{text && <p>{text}</p>}{storageWarning && <p>{storageWarning}</p>}</aside>;
}
export interface ToastProps { message: string; tone?: 'info' | 'success' | 'error'; onDismiss?: () => void; durationMs?: number }
export function Toast({ message, tone = 'info', onDismiss, durationMs = 6000 }: ToastProps) {
  useEffect(() => { if (!onDismiss || durationMs <= 0) return; const timer = setTimeout(onDismiss, durationMs); return () => clearTimeout(timer); }, [onDismiss, durationMs, message]);
  return <div className={`show-toast show-toast-${tone}`} role={tone === 'error' ? 'alert' : 'status'}><span>{message}</span>{onDismiss && <Button variant="secondary" aria-label="Dismiss notification" onClick={onDismiss}>×</Button>}</div>;
}
export interface ConfirmDialogProps { open: boolean; title: string; children: ReactNode; confirmLabel?: string; onConfirm: () => void | Promise<void>; onCancel: () => void; destructive?: boolean }
export function ConfirmDialog({ open, title, children, confirmLabel = 'Confirm', onConfirm, onCancel, destructive = false }: ConfirmDialogProps) {
  const ref = useRef<HTMLDialogElement>(null); const cancelRef = useRef<HTMLButtonElement>(null); const id = useId();
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open || !ref.current) return;
    setError(null);
    const previous = document.activeElement;
    const dialog = ref.current;
    if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', '');
    cancelRef.current?.focus();
    return () => { if (typeof dialog.close === 'function') dialog.close(); else dialog.removeAttribute('open'); if (previous instanceof HTMLElement) previous.focus(); };
  }, [open]);
  if (!open) return null;
  return <dialog ref={ref} className="show-dialog" aria-modal="true" aria-labelledby={`${id}-title`} aria-describedby={`${id}-body`} onCancel={event => { event.preventDefault(); if (!busy) onCancel(); }} onKeyDown={event => {
    if (event.key === 'Escape') { event.preventDefault(); if (!busy) onCancel(); }
    if (event.key === 'Tab') {
      const focusable = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled),a[href],input:not(:disabled),[tabindex="0"]')];
      const first = focusable[0], last = focusable.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
  }}><h2 id={`${id}-title`} className="show-title">{title}</h2><div id={`${id}-body`}>{children}</div>{error && <p role="alert">{error}</p>}<div className="show-actions"><button type="button" ref={cancelRef} className="show-button show-button-secondary" disabled={busy} onClick={onCancel}>Cancel</button><Button variant={destructive ? 'danger' : 'primary'} busy={busy} onClick={async () => { setBusy(true); setError(null); try { await onConfirm(); } catch (failure) { setError(failure instanceof Error ? failure.message : 'Please try again.'); } finally { setBusy(false); } }}>{confirmLabel}</Button></div></dialog>;
}
export function useAnimatedNumber(value: number, durationMs = 600): number {
  const reduced = useReducedMotion();
  const [shown, setShown] = useState(value); const current = useRef(value);
  useEffect(() => {
    if (reduced || durationMs <= 0) { current.current = value; setShown(value); return; }
    const startValue = current.current; let start: number | null = null; let frame = 0;
    const step = (now: number) => { start ??= now; const progress = Math.min(1, (now - start) / durationMs); current.current = Math.round(startValue + (value - startValue) * (1 - (1 - progress) ** 3)); setShown(current.current); if (progress < 1) frame = requestAnimationFrame(step); };
    frame = requestAnimationFrame(step); return () => cancelAnimationFrame(frame);
  }, [value, durationMs, reduced]);
  return reduced ? value : shown;
}
export function PriceDisplay({ cents, label = 'Price', className = '' }: { cents: number | null; label?: string; className?: string }) {
  const shown = useAnimatedNumber(cents ?? 0); const reduced = useReducedMotion();
  return <div className={`show-price ${className}`} data-motion={reduced ? 'still' : 'roll'}><span className="show-price-label">{label}</span><span role="status" className="show-sr">{cents === null ? 'Price not revealed' : formatCents(cents)}</span><span className="show-price-digits" aria-hidden="true">{cents === null ? '$—.——' : formatCents(shown)}</span></div>;
}
export function ScoreCounter({ points, label = 'points' }: { points: number; label?: string }) {
  const shown = useAnimatedNumber(points);
  return <span className="show-score"><span className="show-sr">{points.toLocaleString('en-US')} {label}</span><span aria-hidden="true">{shown.toLocaleString('en-US')} <small>{label}</small></span></span>;
}
export function Countdown({ value, label = 'Time remaining' }: { value: CountdownValue; label?: string }) {
  return <div className={`show-countdown ${value.urgent ? 'show-countdown-urgent' : ''}`} data-paused={value.paused}><div className="show-countdown-label"><span>{value.paused ? 'Paused' : label}</span><strong role="timer" aria-label={`${value.seconds} seconds${value.paused ? ', paused' : ''}`}>{value.seconds}</strong></div><div className="show-countdown-track" aria-hidden="true"><span style={{ transform: `scaleX(${value.progress})` }}/></div></div>;
}
function localImageUrl(value: string): string | null {
  if (!value) return null;
  try { const url = new URL(value, window.location.href); return url.origin === window.location.origin && /^https?:$/.test(url.protocol) ? url.href : null; } catch { return null; }
}
export function ProductImage({ product }: { product: PublicProduct }) {
  const src = localImageUrl(product.imageUrl); const [failed, setFailed] = useState<string | null>(null);
  return <div className="show-product-image">{src && failed !== src ? <img src={src} alt={product.name} onError={() => setFailed(src)} decoding="async"/> : <CategoryIllustration category={product.category}/>}</div>;
}
export function ProductCard({ product, quantity = 1, children }: { product: PublicProduct; quantity?: number; children?: ReactNode }) {
  return <article className="show-product show-card"><ProductImage product={product}/><div className="show-product-copy"><p className="show-eyebrow">{product.brand}{quantity > 1 ? ` · Quantity ${quantity}` : ''}</p><h3 className="show-title">{product.name}</h3><p>{product.description}</p><p>{product.packageSize}</p>{product.specs.length > 0 && <ul>{product.specs.map((spec, index) => <li key={index}>{spec}</li>)}</ul>}<p className="show-retailer">{product.retailer}{product.membershipPricing ? ' · Membership price' : ''}</p><p className="show-hint">Regular retail price — no sales, no coupons</p>{children}</div></article>;
}
export function Podium({ place, team, points, prize, children }: { place: 1 | 2 | 3; team: PublicTeam; points?: number; prize: string; children?: ReactNode }) {
  return <section className={`show-podium show-podium-${place}`} aria-label={`Place ${place}: ${team.name}`}><span className="show-podium-place">{place}</span><TeamBadge team={team}/><ScoreCounter points={points ?? team.totalPoints}/><p>{prize}</p>{children}</section>;
}
