import { act, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DisplayScreen } from './screen';
import { displayStateCatalogue } from './catalogue';
import { usePreviousLeaderboard } from './index';
import { useDisplayBrowser, useDisplayReload } from './browser';
import { FINAL_STEPS, QUESTION_STAGES, type DisplayView, type Notice } from '../../../shared/src';

function fixture(name: string) {
  const entry = displayStateCatalogue.find(entry => entry.name === name);
  if (!entry) throw new Error(`Missing catalogue state: ${name}`);
  const { onEnableSound: _onEnableSound, ...props } = entry.props;
  return structuredClone(props);
}
function view(name: string) {
  const result = fixture(name).view;
  if (!result) throw new Error(`Missing catalogue view: ${name}`);
  return result;
}
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('the television state catalogue', () => {
  it.each(displayStateCatalogue.map(entry => [entry.name, entry.props] as const))('renders %s independently of a server', (_name, props) => {
    const { container } = render(<DisplayScreen {...props}/>);
    expect(screen.getByRole('main')).not.toBeEmptyDOMElement();
    expect(container.querySelector('.tv-stage')).toHaveClass('show-tv');
    expect(screen.queryByText(/bids_revealed|price_reveal|higher_lower|round_intro/)).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });
  it('covers every question type / stage, every phase, all final steps, and the defined edge cases', () => {
    for (const type of ['single', 'cart', 'higher_lower', 'showcase', 'tiebreaker']) {
      for (const stage of QUESTION_STAGES) expect(displayStateCatalogue.some(entry => entry.props.view?.activeQuestion?.type === type && entry.props.view.activeQuestion.stage === stage)).toBe(true);
    }
    for (const step of FINAL_STEPS) expect(displayStateCatalogue.some(entry => entry.props.view?.final?.step === step)).toBe(true);
    for (const phase of ['lobby', 'round_intro', 'question', 'leaderboard', 'final', 'ended']) expect(displayStateCatalogue.some(entry => entry.props.view?.phase === phase)).toBe(true);
    expect(new Set(displayStateCatalogue.map(entry => entry.name)).size).toBe(displayStateCatalogue.length);
  });
  it.each(['lobby / ten teams, long names', 'round intro / round1', 'tiebreaker / preview', ...FINAL_STEPS.map(step => `final / ${step}`)])('keeps ornaments decorative and visible with reduced motion in %s', name => {
    const props = fixture(name);
    const { container, rerender } = render(<DisplayScreen {...props} reducedMotion={false}/>);
    for (const reducedMotion of [false, true]) {
      rerender(<DisplayScreen {...props} reducedMotion={reducedMotion}/>);
      const ornaments = container.querySelectorAll('.show-ornament');
      expect(ornaments).toHaveLength(2);
      for (const ornament of ornaments) {
        expect(ornament).toBeVisible();
        expect(ornament).toHaveAttribute('aria-hidden', 'true');
      }
    }
  });
  it('keeps catalogue item subtotals and exposed totals internally consistent', () => {
    for (const entry of displayStateCatalogue) {
      const active = entry.props.view?.activeQuestion;
      if (!active || !('revealedPrices' in active)) continue;
      for (const item of active.revealedPrices.items) expect(item.subtotalCents).toBe(item.unitPriceCents * item.quantity);
      if (active.revealedPrices.totalRevealed) expect(active.revealedPrices.actualTotalCents).toBe(active.revealedPrices.items.reduce((sum, item) => sum + item.subtotalCents, 0));
    }
  });
  it('shows the canonical QR, textual address, prizes and live roster', () => {
    const props = fixture('lobby / six teams');
    const { rerender } = render(<DisplayScreen {...props}/>);
    expect(screen.getByText('XMAS24')).toBeVisible();
    expect(screen.getByText(props.view!.joinUrl)).toBeVisible();
    expect(screen.getByRole('img', { name: 'Scan to join' })).toBeInTheDocument();
    for (const prize of props.view!.settings.prizes) expect(screen.getByText(prize.name)).toBeVisible();
    for (const player of props.view!.players) expect(screen.getByText(player.name)).toBeVisible();
    const next = structuredClone(props.view!);
    next.players.push({ id: 'new-player', name: 'A new guest', teamId: 'team-0', isBot: false });
    next.teams[0]!.memberIds.push('new-player');
    rerender(<DisplayScreen {...props} view={next}/>);
    expect(screen.getByText('A new guest')).toBeVisible();
  });
  it.each(['single', 'cart', 'higher_lower', 'showcase', 'tiebreaker'])('shows no product or price in a %s teaser', type => {
    const { container } = render(<DisplayScreen {...fixture(`${type} / preview`)}/>);
    expect(screen.getByRole('heading', { name: 'Up next…' })).toBeVisible();
    expect(container.querySelector('.tv-product-image')).toBeNull();
    expect(container.querySelector('.show-price')).toBeNull();
    expect(container).not.toHaveTextContent(/Breville|Costco|\$240/);
  });
  it('keeps answers hidden until the server exposes them and never calculates a hidden total', () => {
    const props = fixture('single / bidding');
    const { container, rerender } = render(<DisplayScreen {...props}/>);
    expect(screen.getAllByText('✓ Locked in')).toHaveLength(5);
    expect(container).not.toHaveTextContent('$240.00');
    rerender(<DisplayScreen {...fixture('single / closed')}/>);
    expect(container).not.toHaveTextContent('$240.00');
    rerender(<DisplayScreen {...fixture('single / bids_revealed')}/>);
    expect(screen.getAllByText('$240.00').length).toBeGreaterThan(0);
    expect(container.querySelector('.tv-price-payoff')).toBeNull();
    rerender(<DisplayScreen {...fixture('cart / seven items mid-reveal, ten teams')}/>);
    expect(container.querySelectorAll('.tv-product-tile')).toHaveLength(7);
    expect(container.querySelectorAll('[data-revealed="true"]')).toHaveLength(3);
    expect(screen.getByText('Running subtotal')).toBeVisible();
    expect(screen.queryByText('Total regular retail price')).not.toBeInTheDocument();
    expect(screen.queryByText('BUSTED · over')).not.toBeInTheDocument();
  });
  it('presents each showcase item, then the complete package, using only supplied products', () => {
    const { container, rerender } = render(<DisplayScreen {...fixture('showcase / item step 1')}/>);
    expect(screen.getByRole('heading', { name: /Wondershop Mini Christmas/ })).toBeVisible();
    expect(screen.queryByRole('heading', { name: /Breville Barista/ })).not.toBeInTheDocument();
    expect(container.querySelectorAll('.tv-product-image')).toHaveLength(1);
    rerender(<DisplayScreen {...fixture('showcase / item step 4')}/>);
    expect(container.querySelectorAll('.tv-product-tile')).toHaveLength(4);
    expect(screen.getByText(/The whole package — one bid/)).toBeVisible();
    rerender(<DisplayScreen {...fixture('showcase / seven items / last item')}/>);
    expect(screen.getByRole('heading', { name: /Alessi Juicy Salif/ })).toBeVisible();
    expect(container.querySelectorAll('.tv-product-image')).toHaveLength(1);
    expect(container.querySelector('.tv-question')).toHaveAttribute('data-item-count', '1');
  });
  it('renders failed or remote images as local artwork without requesting a third party', () => {
    const props = fixture('single / presenting');
    const { container, rerender } = render(<DisplayScreen {...props}/>);
    const img = container.querySelector('img')!;
    fireEvent.error(img);
    expect(screen.getByRole('img', { name: 'kitchen appliance illustration' })).toBeVisible();
    const next = props.view!;
    if (next.activeQuestion?.stage === 'presenting' && 'product' in next.activeQuestion.question) next.activeQuestion.question.product.imageUrl = 'https://example.com/secret.jpg';
    rerender(<DisplayScreen {...props} view={next}/>);
    expect(container.querySelector('img')).toBeNull();
  });
  it('spells out paused, urgent, second attempt, exact and busted outcomes', () => {
    const { rerender } = render(<DisplayScreen {...fixture('countdown / paused')}/>);
    expect(screen.getByRole('timer')).toHaveAccessibleName('4 seconds, paused');
    expect(screen.getByText('Take a breath. The clock is paused.')).toBeVisible();
    rerender(<DisplayScreen {...fixture('countdown / final five')}/>);
    expect(screen.getByText('Final five! Lock it in!')).toBeVisible();
    rerender(<DisplayScreen {...fixture('second attempt / bidding')}/>);
    expect(screen.getByText('Second attempt')).toBeVisible();
    rerender(<DisplayScreen {...fixture('single / price_reveal')}/>);
    expect(screen.getAllByText('EXACT!').length).toBeGreaterThan(0);
    expect(screen.getByText('BUSTED · over')).toBeVisible();
    rerender(<DisplayScreen {...fixture('all over / first attempt')}/>);
    expect(screen.getByText('Everybody overbid — bid again!')).toBeVisible();
  });
  it('names the tiebreak teams and publicly known rank, and uses the completed result for the requested place', () => {
    const { rerender } = render(<DisplayScreen {...fixture('tiebreaker / preview')}/>);
    expect(screen.getByText('Tied for 2nd place')).toBeVisible();
    expect(screen.getByText('Resting Grinch Face · Jingle Bell Rockers')).toBeVisible();
    rerender(<DisplayScreen {...fixture('tiebreaker / results')}/>);
    expect(screen.getByText('For 2nd place')).toBeVisible();
    expect(screen.queryByText('BUSTED · over')).not.toBeInTheDocument();
  });
  it.each(([1, 2, 3] as const).flatMap(place => QUESTION_STAGES.map(stage => [place, stage] as const)))('identifies the eligible tie at place %s during %s', (place, stage) => {
    const props = fixture(`tiebreaker / tied place ${place} / ${stage}`);
    props.view!.leaderboard.reverse();
    props.view!.activeQuestion!.eligibleTeamIds.reverse();
    render(<DisplayScreen {...props}/>);
    expect(screen.getByText(`${stage === 'results' ? 'For' : 'Tied for'} ${['1st', '2nd', '3rd'][place - 1]} place`)).toBeVisible();
  });
  it('uses the remaining subgroup’s rank after an earlier tiebreak, even when scores are still equal', () => {
    const props = fixture('tiebreaker / tied place 3 / bidding');
    props.view!.leaderboard = props.view!.leaderboard.map(entry => ({ ...entry, totalPoints: 100 }));
    props.view!.teams = props.view!.teams.map(team => ({ ...team, totalPoints: 100 }));
    props.view!.tiebreakResults = [{
      id: 'previous-tie', questionId: 'previous-question', attempt: 1, scoreRevision: 1, place: 1,
      teamIds: props.view!.teams.map(team => team.id), completedAt: props.view!.serverNow - 1000,
      entries: props.view!.leaderboard.map(entry => ({ teamId: entry.teamId, rank: entry.rank, differenceCents: entry.rank * 100 })),
    }];
    render(<DisplayScreen {...props}/>);
    expect(screen.getByText('Tied for 3rd place')).toBeVisible();
  });
  it('does not invent a tied place from incomplete or inconsistent eligible standings', () => {
    const props = fixture('tiebreaker / preview');
    props.view!.leaderboard = props.view!.leaderboard.filter(entry => entry.teamId !== 'team-2');
    const { rerender } = render(<DisplayScreen {...props}/>);
    expect(screen.getByText('A prize place is at stake')).toBeVisible();
    const next = fixture('tiebreaker / preview');
    next.view!.leaderboard = next.view!.leaderboard.map(entry => entry.teamId === 'team-2' ? { ...entry, rank: 3 } : entry);
    rerender(<DisplayScreen {...next}/>);
    expect(screen.getByText('A prize place is at stake')).toBeVisible();
  });
  it('uses the recorded host-selected place when a completed tie spans multiple prize slots', () => {
    const props = fixture('tiebreaker / results');
    props.view!.tiebreakResults[0]!.place = 3;
    render(<DisplayScreen {...props}/>);
    expect(screen.getByText('For 3rd place')).toBeVisible();
  });
  it.each(['cart / ten teams', 'showcase / seven items'].flatMap(prefix => ['presenting', 'bidding'].map(stage => `${prefix} / ${stage}`)))('retains a local photograph and full name for each of seven items in %s', name => {
    const props = fixture(name);
    const { container } = render(<DisplayScreen {...props}/>);
    const active = props.view!.activeQuestion;
    if (!active || !('question' in active) || !('items' in active.question)) throw new Error('Expected a package');
    expect(container.querySelectorAll('.tv-product-tile img')).toHaveLength(7);
    for (const { product } of active.question.items) {
      expect(screen.getByRole('heading', { name: product.name })).toBeVisible();
      expect(screen.getByRole('img', { name: product.name })).toHaveAttribute('src', new URL(product.imageUrl, window.location.href).href);
    }
  });
  it('uses configurable scoring and retailer copy', () => {
    const props = fixture('round intro / round1');
    props.view!.settings.scoring.standard = { exact: 777, places: [123, 45, 6] };
    const { rerender } = render(<DisplayScreen {...props}/>);
    expect(screen.getByText(/123 \/ 45 \/ 6 points. An exact bid earns 777/)).toBeVisible();
    rerender(<DisplayScreen {...fixture('cart / presenting')}/>);
    expect(screen.getAllByText(/Costco Same-Day/).length).toBeGreaterThan(0);
    expect(screen.getByText('Regular retail price — no sales, no coupons')).toBeVisible();
  });
  it('shows shared prize winners with every member and respects reduced motion', () => {
    const props = fixture('final / shared third place');
    const { rerender, container } = render(<DisplayScreen {...props}/>);
    expect(screen.getByRole('heading', { name: 'Shared 3rd place!' })).toBeVisible();
    expect(screen.getAllByText('Christmas Mug')).toHaveLength(2);
    for (const teamId of ['team-2', 'team-3']) {
      const team = props.view!.teams.find(team => team.id === teamId)!;
      const podium = screen.getByRole('region', { name: `Place 3: ${team.name}` });
      for (const member of props.view!.players.filter(player => player.teamId === teamId)) expect(podium).toHaveTextContent(member.name);
    }
    rerender(<DisplayScreen {...fixture('reduced motion / exact reveal')}/>);
    expect(container.querySelector('.show-theme')).toHaveAttribute('data-reduced-motion', 'true');
    expect(container.querySelector('.show-confetti')).toHaveAttribute('data-motion', 'still');
    expect(container.querySelector('.show-price')).toHaveAttribute('data-motion', 'still');
  });
  it('cycles one award at a time without advancing the game phase', () => {
    vi.useFakeTimers();
    render(<DisplayScreen {...fixture('final / awards')}/>);
    expect(screen.getByRole('heading', { name: 'Biggest Spender' })).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Christmas Bargain Hunter' })).not.toBeInTheDocument();
    act(() => vi.advanceTimersByTime(9000));
    expect(screen.getByRole('heading', { name: 'Christmas Bargain Hunter' })).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Biggest Spender' })).not.toBeInTheDocument();
    for (let i = 0; i < 4; i++) act(() => vi.advanceTimersByTime(9000));
    expect(screen.getByRole('heading', { name: 'The Comeback Claus' })).toBeVisible();
  });
  it('steps through shared winners and preserves every individual stats highlight', () => {
    vi.useFakeTimers();
    const props = fixture('final / eight shared winners / page 1');
    const { podiumPage: _podiumPage, ...liveProps } = props;
    const { rerender } = render(<DisplayScreen {...liveProps}/>);
    expect(screen.getByText(/Teams 1–3 of 8/)).toBeVisible();
    act(() => vi.advanceTimersByTime(9000));
    expect(screen.getByText(/Teams 4–6 of 8/)).toBeVisible();
    act(() => vi.advanceTimersByTime(9000));
    expect(screen.getByText(/Teams 7–8 of 8/)).toBeVisible();
    rerender(<DisplayScreen {...fixture('final / standings')}/>);
    expect(screen.getByRole('heading', { name: 'Closest bid of the night' })).toBeVisible();
    act(() => vi.advanceTimersByTime(9000));
    expect(screen.getByRole('heading', { name: 'Biggest overbid' })).toBeVisible();
    expect(screen.getByText('$23.45 over')).toBeVisible();
  });
  it('retains the last scene through an outage and explains an unknown room', () => {
    const { rerender } = render(<DisplayScreen {...fixture('connection / reconnecting with last screen')}/>);
    expect(screen.getByText(/Reconnecting/)).toBeVisible();
    expect(screen.getByRole('heading', { name: /Breville Barista/ })).toBeVisible();
    rerender(<DisplayScreen {...fixture('connection / unknown room')}/>);
    expect(screen.getByRole('heading', { name: 'This room isn’t available' })).toBeVisible();
    expect(screen.getByText('Check the room code BAD234 with your host.')).toBeVisible();
  });
  it('retains every ten-team result and all seven item descriptions in the denser layouts', () => {
    const props = fixture('cart / ten teams / results');
    const { rerender, container } = render(<DisplayScreen {...props}/>);
    const active = props.view!.activeQuestion!;
    if (active.stage !== 'results') throw new Error('Expected results');
    for (const result of active.results) {
      const team = props.view!.teams.find(team => team.id === result.teamId)!;
      const card = screen.getByRole('region', { name: team.name });
      expect(card.querySelector('.tv-points-earned [aria-hidden="true"]')).toHaveTextContent(`${result.points} earned`);
      expect(within(card).getByText('earned')).toBeVisible();
    }
    for (const stage of ['presenting', 'bidding'] as const) {
      const next = fixture(`cart / ten teams / ${stage}`);
      rerender(<DisplayScreen {...next}/>);
      const question = next.view!.activeQuestion!;
      if (!('question' in question) || !('items' in question.question)) throw new Error('Expected cart');
      const tiles = container.querySelectorAll('.tv-product-tile');
      expect(tiles).toHaveLength(7);
      question.question.items.forEach(({ product, quantity }, index) => {
        expect(tiles[index]).toHaveTextContent(product.name);
        expect(tiles[index]).toHaveTextContent(`${quantity} × ${product.packageSize}`);
        expect(tiles[index]).toHaveTextContent(product.retailer);
        if (stage === 'presenting') expect(tiles[index]).toHaveTextContent(product.specs[0]!);
      });
      if (stage === 'bidding') {
        expect(container.querySelectorAll('.tv-team-status')).toHaveLength(10);
        expect(screen.getAllByText('✓ Locked in')).toHaveLength(9);
      }
    }
  });
  it('keeps the higher/lower answer alongside the price and all six teams', () => {
    const { container } = render(<DisplayScreen {...fixture('higher_lower / price_reveal')}/>);
    expect(screen.getByText('↑ Higher than $200.00')).toBeVisible();
    expect(container.querySelectorAll('.tv-bid-podium')).toHaveLength(6);
    expect(screen.getByText('Regular retail price')).toBeVisible();
  });
  it('only offers sound and fullscreen; a successful sound gesture removes the affordance', async () => {
    const enable = vi.fn(async () => true);
    const props = fixture('sound / needs a tap');
    const { rerender } = render(<DisplayScreen {...props} onEnableSound={enable}/>);
    expect(within(screen.getByRole('main')).queryByRole('button')).not.toBeInTheDocument();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Tap to enable sound' })));
    expect(enable).toHaveBeenCalledOnce();
    rerender(<DisplayScreen {...props} soundReady onEnableSound={enable}/>);
    expect(screen.queryByRole('button', { name: 'Tap to enable sound' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Fullscreen' })).toBeInTheDocument();
  });
});

describe('display browser lifecycle', () => {
  it('reloads only for display.reload and unsubscribes on unmount', () => {
    const listeners = new Set<(notice: Notice) => void>();
    const subscribe = (listener: (notice: Notice) => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
    const reload = vi.fn();
    const { unmount } = renderHook(() => useDisplayReload(subscribe, reload));
    listeners.forEach(listener => listener({ id: 'n1', at: 1, audience: { kind: 'room' }, event: { type: 'leaderboard.shown' } }));
    expect(reload).not.toHaveBeenCalled();
    listeners.forEach(listener => listener({ id: 'n2', at: 2, audience: { kind: 'display' }, event: { type: 'display.reload' } }));
    expect(reload).toHaveBeenCalledOnce();
    unmount(); expect(listeners.size).toBe(0);
  });
  it('hides the idle cursor and restores it on keyboard or pointer activity', () => {
    vi.useFakeTimers();
    const { result } = renderHook(useDisplayBrowser);
    act(() => vi.advanceTimersByTime(4000)); expect(result.current.idle).toBe(true);
    fireEvent.pointerMove(document); expect(result.current.idle).toBe(false);
    act(() => vi.advanceTimersByTime(4000)); expect(result.current.idle).toBe(true);
    fireEvent.keyDown(document, { key: 'Tab' }); expect(result.current.idle).toBe(false);
  });
  it('requests and releases a wake lock, reacquiring when the document becomes visible', async () => {
    const release = vi.fn(async () => undefined);
    const sentinel = { released: false, release };
    const request = vi.fn(async () => sentinel);
    vi.stubGlobal('navigator', { wakeLock: { request } });
    const { unmount } = renderHook(useDisplayBrowser);
    await act(async () => undefined);
    expect(request).toHaveBeenCalledWith('screen');
    sentinel.released = true;
    await act(async () => document.dispatchEvent(new Event('visibilitychange')));
    expect(request).toHaveBeenCalledTimes(2);
    unmount(); expect(release).toHaveBeenCalledOnce();
  });
  it('handles denied fullscreen and wake-lock requests without losing the screen', async () => {
    vi.stubGlobal('navigator', { wakeLock: { request: vi.fn(async () => { throw new Error('Denied'); }) } });
    const requestFullscreen = vi.fn(async () => { throw new Error('Denied'); });
    Object.defineProperty(document.documentElement, 'requestFullscreen', { value: requestFullscreen, configurable: true });
    const { result } = renderHook(useDisplayBrowser);
    await act(async () => result.current.toggleFullscreen());
    expect(result.current.browserMessage).toContain('Fullscreen was unavailable');
    expect(result.current.fullscreen).toBe(false);
    Reflect.deleteProperty(document.documentElement, 'requestFullscreen');
  });
  it('compares against the previous observed leaderboard, never inventing historical movement', () => {
    const first = view('leaderboard / first visit');
    const { result, rerender } = renderHook(({ current }: { current: DisplayView | null }) => usePreviousLeaderboard(current), { initialProps: { current: first as DisplayView | null } });
    expect(result.current).toBeNull();
    rerender({ current: { ...first, phase: 'question' } });
    const next = { ...first, version: 2, leaderboard: first.leaderboard.map(entry => ({ ...entry, rank: 11 - entry.rank })) };
    rerender({ current: next }); expect(result.current).toEqual(first.leaderboard);
    rerender({ current: { ...next, version: 3 } }); expect(result.current).toEqual(first.leaderboard);
    rerender({ current: { ...next, roomCode: 'NEW234' } }); expect(result.current).toBeNull();
  });
});
