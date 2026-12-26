import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Button, Card, ConfirmDialog, ConnectionBanner, Countdown, Input, MoneyInput, Panel, PlayerChip, Podium, PriceDisplay, ProductCard, ScoreCounter, TeamBadge, Toast } from './components';
import { Confetti, JoinQRCode, Marquee, Ornament, QRCode, Snowfall, WrappedPresent } from './effects';
import { CategoryIllustration, TeamIcon } from './art';
import { ShowTheme, useReducedMotion } from './theme';
import { TEAM_ICON_KEYS } from '../../../shared/src/constants';
import { PRODUCT_CATEGORIES } from '../../../shared/src/index';
import { parseDollarAmount } from '../../../shared/src/money';
import { product } from './testing/fakes';

const team = { id: 't', name: 'Winter Wonders', colour: 'red' as const, icon: 'gift' as const, memberIds: ['p'], captainId: 'p', totalPoints: 300 };
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
describe('production kit', () => {
  it.each([false, true])('renders the entire kit with reduced motion = %s and accessible content', reduced => {
    const { container } = render(<ShowTheme surface="tv" reducedMotion={reduced}><Button>Continue</Button><Input label="Name" hint="Your display name"/><Card>Card body</Card><Panel title="Team panel">Panel body</Panel><TeamBadge team={team}/><PlayerChip player={{ name: 'Chris', isBot: true }} captain connected={false}/><ConnectionBanner status="reconnecting"/><Toast message="Bid saved"/><PriceDisplay cents={123456}/><ScoreCounter points={300}/><Countdown value={{ remainingMs: 4000, seconds: 4, progress: .2, urgent: true, paused: false }}/><ProductCard product={product}/><QRCode value="http://party.test/play/ABC234"/><JoinQRCode publicBaseUrl="http://party.test" roomCode="abc234"/><Podium place={1} team={team} prize="A winter gift"/><Marquee>Welcome to the party</Marquee><Snowfall/><Ornament/><WrappedPresent/><Confetti>Celebration</Confetti></ShowTheme>);
    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled(); expect(screen.getByRole('textbox', { name: 'Name' })).toHaveAccessibleDescription('Your display name'); expect(screen.getByText('Captain')).toBeVisible(); expect(screen.getByText('Offline')).toBeVisible(); expect(screen.getByText('Demo')).toBeVisible();
    expect(screen.getByText('$1,234.56', { selector: '[role="status"]' })).toBeInTheDocument(); expect(screen.getByRole('timer')).toHaveAccessibleName('4 seconds'); expect(screen.getByRole('link', { name: /Join ABC234/ })).toHaveAttribute('href', 'http://party.test/play/ABC234');
    expect(container.querySelector('.show-theme')).toHaveAttribute('data-reduced-motion', String(reduced)); expect(container.querySelector('.show-snow')).toHaveAttribute('data-motion', reduced ? 'still' : 'fall'); expect(container.querySelector('.show-marquee')).toHaveAttribute('data-motion', reduced ? 'still' : 'twinkle'); expect(container.querySelector('.show-confetti')).toHaveAttribute('data-motion', reduced ? 'still' : 'burst'); expect(container.querySelector('.show-price')).toHaveAttribute('data-motion', reduced ? 'still' : 'roll'); expect(container.querySelector('.show-qr path')?.getAttribute('d')?.length).toBeGreaterThan(100);
  });
  it('renders original art for all ten team icons and every product category', () => {
    const { container } = render(<ShowTheme>{TEAM_ICON_KEYS.map(icon => <TeamIcon key={icon} icon={icon} colour="blue"/>)}{PRODUCT_CATEGORIES.map(category => <CategoryIllustration key={category} category={category}/>)}</ShowTheme>);
    expect(container.querySelectorAll('svg')).toHaveLength(TEAM_ICON_KEYS.length + PRODUCT_CATEGORIES.length); expect(new Set([...container.querySelectorAll('svg')].slice(0, 10).map(svg => svg.innerHTML)).size).toBe(10);
    PRODUCT_CATEGORIES.forEach(category => expect(screen.getByRole('img', { name: `${category.replaceAll('_', ' ')} illustration` })).toBeInTheDocument());
  });
  it('falls back without changing the aspect-ratio wrapper; refuses cross-origin image requests and recovers for a new image', () => {
    const { container, rerender } = render(<ProductCard product={product}/>); const frame = container.querySelector('.show-product-image'); fireEvent.error(screen.getByRole('img', { name: product.name })); expect(screen.getByRole('img', { name: 'household illustration' })).toBeInTheDocument(); expect(container.querySelector('.show-product-image')).toBe(frame);
    rerender(<ProductCard product={{ ...product, imageUrl: 'https://other-origin.test/image.png' }}/>); expect(container.querySelector('img')).toBeNull();
    rerender(<ProductCard product={{ ...product, imageUrl: '/media/replacement.png', membershipPricing: true }} quantity={3}/>); expect(screen.getByRole('img', { name: product.name })).toHaveAttribute('src', 'http://localhost:3000/media/replacement.png'); expect(screen.getByText(/Pretend Shop · Membership price/)).toBeInTheDocument(); expect(screen.getByText(/Quantity 3/)).toBeInTheDocument();
  });
  it('responds to the system motion preference and immediately shows the final value when reduced', () => {
    const listeners = new Set<() => void>(); let matches = false;
    vi.stubGlobal('matchMedia', () => ({ get matches() { return matches; }, addEventListener: (_: string, listener: () => void) => listeners.add(listener), removeEventListener: (_: string, listener: () => void) => listeners.delete(listener) }));
    const { result } = renderHook(useReducedMotion); expect(result.current).toBe(false); act(() => { matches = true; listeners.forEach(listener => listener()); }); expect(result.current).toBe(true);
    const component = render(<ShowTheme><PriceDisplay cents={100}/><ScoreCounter points={1}/></ShowTheme>); component.rerender(<ShowTheme><PriceDisplay cents={1999}/><ScoreCounter points={500}/></ShowTheme>); expect(component.container.querySelector('.show-price-digits')).toHaveTextContent('$19.99'); expect(component.container.querySelector('.show-score [aria-hidden]')).toHaveTextContent('500 points');
  });
  it('animates scores toward the new value and finishes at it', () => {
    vi.useFakeTimers(); vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => setTimeout(() => callback(Date.now()), 16)); vi.stubGlobal('cancelAnimationFrame', (handle: number) => clearTimeout(handle));
    const { container, rerender } = render(<ScoreCounter points={0}/>); rerender(<ScoreCounter points={100}/>); act(() => vi.advanceTimersByTime(160)); const partial = container.querySelector('.show-score [aria-hidden]')?.textContent; expect(partial).not.toBe('100 points'); act(() => vi.advanceTimersByTime(600)); expect(container.querySelector('.show-score [aria-hidden]')).toHaveTextContent('100 points');
  });
  it('offers explicit disabled/busy states, errors, paused/hidden prices and notification dismissal', () => {
    vi.useFakeTimers(); const dismiss = vi.fn(); const { rerender } = render(<ShowTheme><Button busy>Lock bid</Button><Input label="Team" error="Name already taken"/><ConnectionBanner status="refused" reason={{ code: 'UNAUTHORIZED', message: 'Join again.' }} storageWarning="Cannot save session"/><Toast message="Saved" onDismiss={dismiss} durationMs={1000}/><PriceDisplay cents={null}/><Countdown value={{ remainingMs: 3000, seconds: 3, progress: .3, urgent: true, paused: true }}/></ShowTheme>);
    expect(screen.getByRole('button', { name: /Lock bid/ })).toBeDisabled(); expect(screen.getByLabelText('Team')).toHaveAttribute('aria-invalid', 'true'); expect(screen.getByText('Join again.')).toBeVisible(); expect(screen.getByText('Cannot save session')).toBeVisible(); expect(screen.getByRole('timer')).toHaveAccessibleName('3 seconds, paused'); expect(screen.getByText('Price not revealed')).toBeInTheDocument(); fireEvent.click(screen.getByRole('button', { name: 'Dismiss notification' })); expect(dismiss).toHaveBeenCalledOnce(); act(() => vi.advanceTimersByTime(1000)); expect(dismiss).toHaveBeenCalledTimes(2);
    rerender(<ConnectionBanner status="live"/>); expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
  it('confirms explicitly, traps focus, handles cancellation/errors and restores focus', async () => {
    const confirm = vi.fn(async () => { throw new Error('Server unavailable'); }); const cancel = vi.fn(); const previous = document.createElement('button'); document.body.append(previous); previous.focus();
    const { rerender } = render(<ShowTheme><ConfirmDialog open title="Reset game?" onConfirm={confirm} onCancel={cancel} destructive><p>This clears scores.</p></ConfirmDialog></ShowTheme>);
    expect(screen.getByRole('dialog')).toHaveAccessibleName('Reset game?'); expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus(); fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Tab', shiftKey: true }); expect(screen.getByRole('button', { name: 'Confirm' })).toHaveFocus(); fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Tab' }); expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus(); fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' }); expect(cancel).toHaveBeenCalledOnce();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))); expect(confirm).toHaveBeenCalledOnce(); expect(screen.getByRole('alert')).toHaveTextContent('Server unavailable');
    rerender(<ShowTheme><ConfirmDialog open={false} title="Reset game?" onConfirm={confirm} onCancel={cancel}>Clear</ConfirmDialog></ShowTheme>); expect(previous).toHaveFocus(); previous.remove();
  });
});
describe('money at the input edge', () => {
  it.each([['24.99', 2499], ['0.01', 1], ['1.2', 120], ['$42', 4200], ['1000000.00', 100000000], ['', null], ['0', null], ['1.999', null], ['-5', null], ['1e3', null], ['1,000', null], ['1000000.01', null]] as const)('parses %s into integer cents or null', (input, cents) => expect(parseDollarAmount(input)).toBe(cents));
  it('opens a decimal numeric keypad and preserves partially typed text while emitting parsed cents', () => {
    const changed = vi.fn(); const { rerender } = render(<MoneyInput label="Your bid" valueCents={null} onValueChange={changed}/>); const input = screen.getByLabelText('Your bid'); expect(input).toHaveAttribute('inputmode', 'decimal'); fireEvent.change(input, { target: { value: '12.' } }); expect(changed).toHaveBeenLastCalledWith(null, '12.'); expect(input).toHaveValue('12.'); fireEvent.change(input, { target: { value: '12.34' } }); expect(changed).toHaveBeenLastCalledWith(1234, '12.34');
    rerender(<MoneyInput label="Your bid" valueCents={500} onValueChange={changed}/>); expect(input).toHaveValue('5.00');
  });
});
