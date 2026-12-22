import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Ack } from '../../../shared/src/commands';
import { PHASES, QUESTION_STAGES } from '../../../shared/src/constants';
import type { PlayerView } from '../../../shared/src/views';
import { PlayerScreen } from './screen';
import { catalogueProps, catalogueQuestion, catalogueView, playerStateCatalogue } from './catalogue';

function playing(type: 'single' | 'higher_lower' = 'single', patch: Partial<PlayerView> = {}) {
  return catalogueView({ phase: 'question', registrationOpen: false, activeQuestion: catalogueQuestion(type, 'bidding'), ...patch });
}
function controller(view = playing(), send = vi.fn(async (): Promise<Ack> => ({ ok: true }))) {
  const props = { ...catalogueProps(view), send };
  return { ...render(<PlayerScreen {...props}/>), props, send };
}
async function typeBid(value = '24.99') {
  fireEvent.change(screen.getByRole('textbox', { name: 'Official bid ($)' }), { target: { value } });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Review & lock' })));
}

describe('player catalogue and privacy', () => {
  it.each(playerStateCatalogue)('renders catalogue: $name', ({ props }) => {
    const { container } = render(<PlayerScreen {...props}/>);
    expect(container.querySelector('.show-theme')).toHaveClass('show-phone');
    expect(screen.getByRole('main')).toBeInTheDocument();
    expect(screen.getByRole('banner')).toHaveTextContent('The Price Is Right: Christmas Edition');
    expect(document.title).toBe('The Price Is Right: Christmas Edition');
    expect(container.textContent).not.toMatch(/bids_revealed|price_reveal|higher_lower/);
    const active = props.view?.activeQuestion;
    if (active && (active.stage === 'bidding' || active.stage === 'closed' || active.stage === 'bids_revealed' || active.stage === 'price_reveal')) {
      const summary = screen.getByRole('region', { name: 'Current item' });
      expect(summary).toBeVisible();
      expect(screen.getByRole('main')).not.toContainElement(summary);
      if ('items' in active.question) {
        expect(summary).toHaveTextContent(active.question.title);
        expect(summary).toHaveTextContent(active.type === 'cart' ? '1 product · 3 units' : '2 products');
      } else {
        expect(summary).toHaveTextContent(active.question.product.name);
        expect(summary).toHaveTextContent(active.question.product.packageSize);
        if (active.question.type === 'higher_lower') expect(summary).toHaveTextContent('Compare with $29.99');
      }
    } else {
      expect(screen.queryByRole('region', { name: 'Current item' })).not.toBeInTheDocument();
    }
  });
  it('catalogues every phase, stage and question type', () => {
    const views = playerStateCatalogue.flatMap(entry => entry.props.view ? [entry.props.view] : []);
    for (const phase of PHASES) expect(views.some(view => view.phase === phase)).toBe(true);
    for (const type of ['single', 'cart', 'higher_lower', 'showcase', 'tiebreaker']) {
      for (const stage of QUESTION_STAGES) expect(views.some(view => view.activeQuestion?.type === type && view.activeQuestion.stage === stage)).toBe(true);
    }
  });
  it('renders only public products, own suggestions and released prices', () => {
    const { rerender } = controller();
    expect(screen.getByText('The Christmas Shop')).toBeVisible();
    expect(screen.getAllByText(/regular retail price — no sales, no coupons/i).length).toBeGreaterThan(0);
    expect(screen.queryByText('$24.99')).not.toBeInTheDocument();
    const partial = catalogueQuestion('showcase', 'price_reveal');
    if (partial.stage !== 'price_reveal') throw new Error('Expected price reveal fixture');
    rerender(<PlayerScreen {...catalogueProps(playing('single', { activeQuestion: { ...partial, revealedPrices: { totalRevealed: false, items: partial.revealedPrices.items.slice(0, 1) } } }))}/>);
    expect(screen.getByText(/\$24.99 each/)).toBeVisible();
    expect(screen.queryByText(/\$79.99/)).not.toBeInTheDocument();
    expect(screen.queryByText(/\$104.98/)).not.toBeInTheDocument();
    expect(screen.getByText('Price not revealed')).toBeInTheDocument();
  });
  it('preview reveals no product and spectators cannot bid', () => {
    const { rerender } = controller(playing('single', { activeQuestion: catalogueQuestion('single', 'preview') }));
    expect(screen.queryByText('Snow Day Stoneware Mug')).not.toBeInTheDocument();
    rerender(<PlayerScreen {...catalogueProps(playing('single', { activeQuestion: catalogueQuestion('tiebreaker', 'bidding'), ownTeam: { teamId: 'bells', lockedBid: null, suggestions: [], canClaimCaptain: false } }))}/>);
    expect(screen.getByText('You’re spectating this tiebreaker')).toBeVisible();
    expect(screen.queryByRole('textbox', { name: 'Official bid ($)' })).not.toBeInTheDocument();
  });
});

describe('bids and command acknowledgement', () => {
  it('requires two deliberate taps, supports cancellation and sends integer cents', async () => {
    const { send } = controller(); await typeBid();
    expect(send).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toHaveAccessibleName('Lock in $24.99?');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await typeBid();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Yes, lock in' })));
    expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'bid.submit', value: { kind: 'price', amountCents: 2499 } });
    expect(screen.getByText('Locked in $24.99.')).toBeVisible();
  });
  it('replaces bid feedback with a single lock and leaves no toast on the final standings', async () => {
    const { rerender, props } = controller();
    await typeBid();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Yes, lock in' })));
    expect(screen.getByText('Locked in $24.99.')).toBeVisible();
    const locked = playing('single', { ownTeam: { ...props.view!.ownTeam!, lockedBid: { kind: 'price', amountCents: 2499 } } });
    rerender(<PlayerScreen {...props} view={locked} status="reconnecting"/>);
    expect(screen.getByText('Reconnecting… Your place is saved. Please wait.')).toBeVisible();
    expect(screen.getAllByText(/Locked in/)).toHaveLength(1);
    expect(screen.getByText('✓ Locked in · $24.99')).toBeVisible();
    rerender(<PlayerScreen {...playerStateCatalogue.find(entry => entry.name === 'Ended / winner')!.props}/>);
    expect(screen.getByText('Thanks for playing!')).toBeVisible();
    expect(screen.queryByText(/Locked in/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Dismiss notification' })).not.toBeInTheDocument();
  });
  it('ignores a late bid confirmation after the show ends', async () => {
    let resolve!: (ack: Ack) => void;
    const { rerender } = controller(playing(), vi.fn(() => new Promise<Ack>(done => { resolve = done; })));
    await typeBid();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, lock in' }));
    rerender(<PlayerScreen {...playerStateCatalogue.find(entry => entry.name === 'Ended / winner')!.props}/>);
    await act(async () => resolve({ ok: true }));
    expect(screen.queryByText(/Locked in/)).not.toBeInTheDocument();
  });
  it.each(['', '0', '-1', '1.999', '1e3', '1000000.01', '12.'])('does not offer to lock invalid money: %s', value => {
    controller(); const input = screen.getByLabelText('Official bid ($)');
    expect(input).toHaveAttribute('inputmode', 'decimal');
    fireEvent.change(input, { target: { value } });
    expect(screen.getByRole('button', { name: 'Review & lock' })).toBeDisabled();
  });
  it('calls out an unusually large amount at confirmation', async () => {
    controller(); await typeBid('1000000');
    expect(screen.getByRole('dialog')).toHaveTextContent('double-check the dollars and cents');
  });
  it('keeps the refusal visible and never pretends a rejected bid locked', async () => {
    const send = vi.fn(async (): Promise<Ack> => ({ ok: false, error: { code: 'BIDDING_CLOSED', message: 'The bidding deadline has passed.' } }));
    controller(playing(), send); await typeBid();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Yes, lock in' })));
    expect(within(screen.getByRole('dialog')).getByRole('alert')).toHaveTextContent('The bidding deadline has passed.');
    expect(screen.queryByText(/Locked in/)).not.toBeInTheDocument();
  });
  it('gives teammates private suggestions, not official bid controls', async () => {
    const { send } = controller(playing('single', { playerId: 'alex' }));
    expect(screen.getAllByText(/captain.*locks/i).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Review & lock' })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Your suggestion ($)'), { target: { value: '23.10' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send suggestion' })));
    expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'suggestion.set', value: { kind: 'price', amountCents: 2310 } });
    expect(screen.getByText(/Shared \$23.10 with your team/)).toBeVisible();
  });
  it('selects higher/lower with large buttons, then confirms the official choice', async () => {
    const { send } = controller(playing('higher_lower'));
    fireEvent.click(screen.getByRole('button', { name: '↓ Lower' }));
    expect(screen.getByRole('button', { name: '↓ Lower' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Review & lock' }));
    expect(send).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toHaveAccessibleName('Lock in Lower?');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Yes, lock in' })));
    expect(send).toHaveBeenCalledWith({ type: 'bid.submit', value: { kind: 'choice', choice: 'lower' } });
  });
  it('shows the server lock to every member and removes controls', () => {
    controller(playing('single', { playerId: 'alex', ownTeam: { teamId: 'sleighers', lockedBid: { kind: 'price', amountCents: 2499 }, suggestions: [], canClaimCaptain: false } }));
    expect(screen.getByText('✓ Locked in · $24.99')).toBeVisible();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });
  it('keeps a pending command visible across reconnect, then reports its refusal', async () => {
    let resolve!: (ack: Ack) => void;
    const send = vi.fn(() => new Promise<Ack>(done => { resolve = done; }));
    const { rerender, props } = controller(playing(), send); await typeBid();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, lock in' }));
    rerender(<PlayerScreen {...props} status="reconnecting" pendingCount={1}/>);
    expect(screen.getByText(/Your action is waiting for the connection/)).toBeVisible();
    expect(screen.getByText('Snow Day Stoneware Mug')).toBeInTheDocument();
    await act(async () => resolve({ ok: false, error: { code: 'PAUSED', message: 'The countdown is paused.' } }));
    rerender(<PlayerScreen {...props} pendingCount={0}/>);
    expect(screen.getAllByText('The countdown is paused.').length).toBeGreaterThan(0);
  });
  it('closes confirmation when bidding closes and resets a draft for the rebid', async () => {
    const { rerender, send } = controller(); await typeBid();
    rerender(<PlayerScreen {...catalogueProps(playing('single', { activeQuestion: catalogueQuestion('single', 'closed') }))} send={send}/>);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByText('You were not in time')).toBeVisible();
    rerender(<PlayerScreen {...catalogueProps(playing('single', { activeQuestion: { ...catalogueQuestion('single', 'bidding'), attempt: 2 } }))} send={send}/>);
    expect(screen.getByLabelText('Official bid ($)')).toHaveValue('');
    expect(screen.getByText('Everyone went over — fresh guesses!')).toBeVisible();
    expect(send).not.toHaveBeenCalled();
  });
});

describe('teams and recovery', () => {
  it('shows full teams, unused default names and raced-seat refusals', async () => {
    const view = catalogueView({ ownTeam: null });
    const send = vi.fn(async (): Promise<Ack> => ({ ok: false, error: { code: 'TEAM_FULL', message: 'That last seat was just taken.' } }));
    controller(view, send);
    expect(screen.getByRole('button', { name: 'Resting Grinch Face is full' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'The Sleighers' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Naughty Listers' }));
    expect(screen.getByLabelText('Team name')).toHaveValue('Naughty Listers');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Join The Sleighers' })));
    expect(screen.getByRole('alert')).toHaveTextContent('That last seat was just taken.');
  });
  it('creates custom teams and permits a lobby switch only while registration is open', async () => {
    const { rerender, props, send } = controller(catalogueView());
    fireEvent.click(screen.getByRole('button', { name: 'Change teams' }));
    fireEvent.change(screen.getByLabelText('Team name'), { target: { value: 'Snow Good' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Create team' })));
    expect(send).toHaveBeenCalledWith({ type: 'team.create', name: 'Snow Good' });
    rerender(<PlayerScreen {...props} view={catalogueView({ registrationOpen: false })}/>);
    expect(screen.queryByRole('button', { name: 'Change teams' })).not.toBeInTheDocument();
  });
  it('claims captaincy and updates controls immediately after host reassignment', async () => {
    const view = playing('single', { playerId: 'alex', ownTeam: { teamId: 'sleighers', lockedBid: null, suggestions: [], canClaimCaptain: true } });
    const { rerender, props, send } = controller(view);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Take over as captain' })));
    expect(send).toHaveBeenCalledWith({ type: 'captain.claim' });
    rerender(<PlayerScreen {...props} view={{ ...view, teams: view.teams.map(team => team.id === 'sleighers' ? { ...team, captainId: 'alex' } : team), ownTeam: { ...view.ownTeam!, canClaimCaptain: false } }}/>);
    expect(screen.getByLabelText('Official bid ($)')).toBeVisible();
    expect(screen.queryByLabelText('Your suggestion ($)')).not.toBeInTheDocument();
  });
  it('submits only a display name and shows the server refusal', async () => {
    const join = vi.fn(async () => { throw new Error('Registration is closed. Ask the host to reopen it.'); });
    render(<PlayerScreen {...catalogueProps(null)} needsCredentials join={join}/>);
    expect(screen.getAllByRole('textbox')).toHaveLength(1);
    fireEvent.change(screen.getByLabelText('Display name'), { target: { value: ' Holly ' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Let’s play' })));
    expect(join).toHaveBeenCalledWith('Holly');
    expect(screen.getByRole('alert')).toHaveTextContent('Registration is closed');
  });
  it('fits the dock to visual viewport resize and ignores pinch zoom', () => {
    const viewport = new EventTarget();
    Object.assign(viewport, { height: 640, offsetTop: 0, scale: 1 });
    vi.stubGlobal('visualViewport', viewport);
    const { container, unmount } = controller();
    const frame = container.querySelector<HTMLElement>('.player-viewport')!;
    expect(frame.style.getPropertyValue('--phone-height')).toBe('640px');
    Object.assign(viewport, { height: 300, offsetTop: 40 }); viewport.dispatchEvent(new Event('resize'));
    expect(frame.style.getPropertyValue('--phone-height')).toBe('300px');
    expect(frame.style.getPropertyValue('--phone-top')).toBe('40px');
    expect(frame.dataset.compact).toBe('true');
    Object.assign(viewport, { height: 150, scale: 2 }); viewport.dispatchEvent(new Event('resize'));
    expect(frame.style.getPropertyValue('--phone-height')).toBe('300px');
    unmount(); vi.unstubAllGlobals();
  });
});
