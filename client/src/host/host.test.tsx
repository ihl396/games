import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { hostStateCatalogue, hostFixture, hostProps, questionFixture } from './catalogue';
import { HostScreen } from './screen';
import { nextAction, prizeTies } from './play';
import { lineupOrder } from './shuffle';
import type { HostScreenProps } from './model';
import type { Product, QuestionBank, QuestionDef, ResolvedQuestion } from '../../../shared/src';
import { hostCommandSchema } from '../../../shared/src/commands';

function renderHost(props: HostScreenProps = hostProps()) { return render(<HostScreen {...props}/>); }
function commandSpy(props: HostScreenProps) { const send = vi.fn<HostScreenProps['send']>().mockResolvedValue({ ok: true }); props.send = send; return send; }
function upload(input: HTMLElement, value: unknown) { fireEvent.change(input, { target: { files: [{ name: 'bank.json', text: async () => JSON.stringify(value) }] } }); }

function validBank(): QuestionBank {
  const lineup = hostFixture().lineup; const products: Product[] = [];
  const resolved = [...lineup.rounds.flatMap<ResolvedQuestion>(round => round.questions), ...lineup.backups, ...lineup.tiebreakers];
  const questions = resolved.map((question): QuestionDef => {
    const items = 'items' in question ? question.items : [{ product: question.product, quantity: 1 }];
    const references = items.map((item, index) => { const id = `${question.id}-product-${index}`; products.push({ ...item.product, id }); return { productId: id, quantity: item.quantity }; });
    if (question.type === 'cart' || question.type === 'showcase') return { id: question.id, type: question.type, title: question.title, subtitle: question.subtitle, items: references };
    if (question.type === 'higher_lower') return { id: question.id, type: question.type, productId: references[0]!.productId, proposedPriceCents: question.proposedPriceCents };
    return { id: question.id, type: question.type, productId: references[0]!.productId };
  });
  return { schemaVersion: 1, generatedOn: '2026-12-05', products, questions, lineup: { rounds: [{ id: 'round1', type: 'single', questionIds: lineup.rounds[0].questions.map(question => question.id) }, { id: 'round2', type: 'cart', questionIds: lineup.rounds[1].questions.map(question => question.id) }, { id: 'round3', type: 'higher_lower', questionIds: lineup.rounds[2].questions.map(question => question.id) }, { id: 'round4', type: 'showcase', questionIds: lineup.rounds[3].questions.map(question => question.id) }], backups: lineup.backups.map(question => question.id), tiebreakers: lineup.tiebreakers.map(question => question.id) } };
}

describe('host state catalogue', () => {
  it.each(hostStateCatalogue.map(entry => [entry.name, entry.props] as const))('renders %s without a server', (_name, props) => {
    const { container } = renderHost(props);
    expect(screen.getByRole('main')).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/price_reveal|bids_revealed|higher_lower/);
    for (const link of container.querySelectorAll('a')) expect(link.href).not.toMatch(/hostToken|priceCents|actualTotal|answer=/);
    if (props.view && (!props.initialPanel || props.initialPanel === 'show')) {
      const next = nextAction(props.view); if (next) expect(screen.getByRole('button', { name: `${next.label}` })).toBeInTheDocument();
      const timer = props.view.activeQuestion?.timer;
      if (timer?.status === 'running' || timer?.status === 'paused') {
        expect(screen.getByRole('timer')).toHaveTextContent('22');
        expect(props.countdown).toMatchObject({ remainingMs: 22000, seconds: 22, progress: 22 / 30, paused: timer.status === 'paused' });
      } else {
        expect(screen.queryByRole('timer')).not.toBeInTheDocument();
        expect(props.countdown).toMatchObject({ remainingMs: 0, seconds: 0, progress: 0, paused: false });
      }
    }
  });
  it('covers all five question types at every stage', () => {
    for (const type of ['single', 'cart', 'higher_lower', 'showcase', 'tiebreaker']) for (const stage of ['preview', 'presenting', 'bidding', 'closed', 'bids_revealed', 'price_reveal', 'results']) expect(hostStateCatalogue.some(entry => entry.props.view?.activeQuestion?.type === type && entry.props.view.activeQuestion.stage === stage)).toBe(true);
  });
});

describe('host play presentation', () => {
  it('labels the console private and shows the room code', () => {
    renderHost();
    expect(screen.getByText('Private host')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('ABC234');
  });
  it.each(['preview', 'bidding'] as const)('omits the secondary controls panel during %s when there are no secondary actions', stage => {
    renderHost(hostProps(questionFixture('single', stage)));
    expect(screen.queryByRole('heading', { name: 'Other show controls' })).not.toBeInTheDocument();
  });
  it('keeps the secondary controls panel when reopening bidding is available', () => {
    renderHost(hostProps(questionFixture('single', 'closed')));
    expect(screen.getByRole('heading', { name: 'Other show controls' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Reopen bidding/ })).toBeInTheDocument();
  });
  it.each([
    ['preview', 'Waiting for the host to show the product.'],
    ['presenting', 'Waiting for the host to open bidding.'],
    ['closed', 'Waiting for the host to reveal the bids or reopen bidding.'],
    ['bids_revealed', 'Waiting for the host to reveal the price.'],
    ['price_reveal', 'Waiting for the host to show the points.'],
    ['results', 'Waiting for the host to show the standings or continue the show.'],
  ] as const)('explains what %s is waiting for and hides a stale countdown', (stage, message) => {
    const props = hostProps(questionFixture('single', stage));
    props.countdown = hostProps(questionFixture('single', 'bidding')).countdown;
    renderHost(props);
    expect(screen.queryByRole('timer')).not.toBeInTheDocument();
    expect(screen.queryByText('Time remaining')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^(Pause|Resume|Close|\+\d+s)$/ })).not.toBeInTheDocument();
    expect(screen.getByText(message)).toBeInTheDocument();
  });
  it.each(['running', 'paused'] as const)('shows the countdown and controls while the timer is %s', status => {
    const view = questionFixture('single', 'bidding');
    if (status === 'paused') {
      view.activeQuestion!.timer = { status, durationMs: 30000, remainingMs: 22000 };
      view.legalCommands = view.legalCommands.filter(type => type !== 'timer.pause').concat('timer.resume');
    }
    renderHost(hostProps(view));
    expect(screen.getByRole('timer', { name: status === 'paused' ? '22 seconds, paused' : '22 seconds' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: status === 'paused' ? 'Resume' : 'Pause' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^\+\d+s$/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
  });
  it('hides the countdown and timer controls after expiry even before the next stage arrives', () => {
    const view = questionFixture('single', 'bidding');
    view.activeQuestion!.timer = { status: 'expired', durationMs: 30000 };
    renderHost(hostProps(view));
    expect(screen.queryByRole('timer')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^(Pause|Resume|Close|\+\d+s)$/ })).not.toBeInTheDocument();
    expect(screen.getByText('Bidding time is up. Waiting for bidding to close.')).toBeInTheDocument();
  });
});

describe('lobby pre-flight', () => {
  it('shows readiness, registration and a TV sound reminder before starting', () => {
    renderHost();
    const checklist = within(screen.getByRole('region', { name: 'Pre-flight checklist' }));
    expect(checklist.getAllByRole('listitem')).toHaveLength(5);
    expect(checklist.getAllByRole('img', { name: 'Ready' })).toHaveLength(3);
    expect(checklist.getByRole('link')).toHaveAttribute('href', hostFixture().joinUrl);
    expect(checklist.getByText('6 teams with players')).toBeInTheDocument();
    expect(checklist.getByText(/6\/6 captains online/)).toBeInTheDocument();
    expect(checklist.getByText(/Registration open/)).toBeInTheDocument();
    expect(checklist.getByText('Enable sound on the TV.')).toBeInTheDocument();
  });
  it.each(['localhost', '127.0.0.1', '[::1]', '0.0.0.0'])('warns about %s without disabling the authoritative start action', async hostname => {
    const view = hostFixture(); view.joinUrl = `http://${hostname}:3000/play/ABC234`; view.players[0]!.connected = false; view.registrationOpen = false; view.settings.audio.muted = true;
    const props = hostProps(view); const send = commandSpy(props); renderHost(props);
    const checklist = within(screen.getByRole('region', { name: 'Pre-flight checklist' }));
    expect(checklist.getAllByRole('img', { name: 'Check' })).toHaveLength(2);
    expect(checklist.getByText(/Choose a LAN address in Settings/)).toBeInTheDocument();
    expect(checklist.getByText(/5\/6 captains online/)).toBeInTheDocument();
    expect(checklist.getByText('Registration locked')).toBeInTheDocument();
    expect(checklist.getByText(/Unmute TV sound in Settings/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Start the show' }));
    await waitFor(() => expect(send).toHaveBeenCalledWith({ type: 'game.start' }));
  });
  it('counts populated teams and updates captain readiness from each snapshot', () => {
    const props = hostStateCatalogue.find(entry => entry.name === 'Lobby pre-flight one populated team and one empty team')!.props;
    const rendered = renderHost(props);
    let checklist = within(screen.getByRole('region', { name: 'Pre-flight checklist' }));
    expect(checklist.getByText('1 team with players · minimum 2')).toBeInTheDocument();
    expect(checklist.getByText(/1\/2 captains online/)).toBeInTheDocument();
    expect(checklist.getAllByRole('img', { name: 'Check' })).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Start the show' })).toBeEnabled();
    rendered.rerender(<HostScreen {...hostProps()}/>);
    checklist = within(screen.getByRole('region', { name: 'Pre-flight checklist' }));
    expect(checklist.queryByRole('img', { name: 'Check' })).not.toBeInTheDocument();
    expect(checklist.getByText(/6\/6 captains online/)).toBeInTheDocument();
    rendered.rerender(<HostScreen {...hostProps(questionFixture('single', 'preview'))}/>);
    expect(screen.queryByRole('region', { name: 'Pre-flight checklist' })).not.toBeInTheDocument();
  });
  it('flags a silent mix even with master volume on', () => {
    const view = hostFixture();
    Object.assign(view.settings.audio, { musicVolume: 0, effects: false, announcerVolume: 0 });
    renderHost(hostProps(view));
    expect(screen.getByText(/All tracks silent/)).toBeInTheDocument();
  });
  it('does not report an empty roster as ready and calls out zero TV volume', () => {
    const view = hostFixture(); view.players = []; view.teams = []; view.leaderboard = []; view.settings.audio.volume = 0;
    renderHost(hostProps(view));
    const checklist = within(screen.getByRole('region', { name: 'Pre-flight checklist' }));
    expect(checklist.getAllByRole('img', { name: 'Check' })).toHaveLength(2);
    expect(checklist.getByText(/0\/0 captains online/)).toBeInTheDocument();
    expect(checklist.getByText(/Raise TV volume in Settings/)).toBeInTheDocument();
  });
});

describe('authoritative commands and recovery', () => {
  it('uses the legal list even when the phase would suggest a different action', async () => {
    const view = questionFixture('single', 'preview'); view.legalCommands = ['results.show']; const props = hostProps(view); const send = commandSpy(props);
    renderHost(props); expect(screen.queryByRole('button', { name: /Show the product/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show the points' }));
    await waitFor(() => expect(send).toHaveBeenCalledWith({ type: 'results.show' }));
  });
  it('shows a server refusal in words without changing the snapshot', async () => {
    const props = hostProps(questionFixture('single', 'preview')); props.send = vi.fn().mockResolvedValue({ ok: false, error: { code: 'INVALID_STATE', message: 'Another host already advanced this question.' } });
    renderHost(props); fireEvent.click(screen.getByRole('button', { name: 'Show the product' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Another host already advanced this question.');
    expect(screen.getByText('Up next · Attempt 1')).toBeInTheDocument();
  });
  it('prevents duplicate commands while an acknowledgement is pending', async () => {
    const props = hostProps(questionFixture('single', 'bidding')); let resolve: (ack: { ok: true }) => void = () => {};
    props.send = vi.fn<HostScreenProps['send']>(() => new Promise(done => { resolve = done; }));
    renderHost(props); const button = screen.getByRole('button', { name: 'Close bidding' }); fireEvent.click(button); fireEvent.click(button);
    expect(props.send).toHaveBeenCalledTimes(1); expect(button).toBeDisabled(); resolve({ ok: true }); await waitFor(() => expect(button).not.toBeDisabled());
  });
  it('keeps controls disabled while reconnecting, including open confirmation dialogs', async () => {
    const props = { ...hostProps(questionFixture('single', 'results')), initialPanel: 'recovery' as const }; const send = commandSpy(props);
    const rendered = renderHost(props); fireEvent.click(screen.getByRole('button', { name: 'End the game' }));
    rendered.rerender(<HostScreen {...props} status="reconnecting"/>);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'End the game' }));
    await waitFor(() => expect(screen.getAllByText(/room is disconnected/).length).toBeGreaterThan(0)); expect(send).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Reload the TV' })).toBeDisabled();
  });
  it('rechecks legality after confirmation opens', async () => {
    const props = { ...hostProps(questionFixture('single', 'results')), initialPanel: 'recovery' as const }; const send = commandSpy(props); const rendered = renderHost(props);
    fireEvent.click(screen.getByRole('button', { name: 'Invalidate without replacement' }));
    rendered.rerender(<HostScreen {...props} view={{ ...props.view!, legalCommands: [] }}/>);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Invalidate question' }));
    await waitFor(() => expect(screen.getAllByText(/no longer available/).length).toBeGreaterThan(0)); expect(send).not.toHaveBeenCalled();
  });
  it('offers a rebid and preserves reveal as a secondary legal choice', async () => {
    const props = hostStateCatalogue.find(entry => entry.name === 'All over · rebid offered')!.props; const send = commandSpy(props); renderHost(props);
    expect(screen.getByText(/Every submitted bid is over/)).toBeInTheDocument(); fireEvent.click(screen.getByRole('button', { name: 'Give everyone a second chance' })); await waitFor(() => expect(send).toHaveBeenCalledWith({ type: 'rebid.start' })); expect(screen.getByRole('button', { name: 'Reveal the bids' })).toBeInTheDocument();
  });
  it('requires a score reason and sends signed integer points', async () => {
    const props = { ...hostProps(questionFixture('single', 'results')), initialPanel: 'recovery' as const, initialScoreDialog: true }; const send = commandSpy(props); renderHost(props);
    fireEvent.change(screen.getByLabelText('Points to add or subtract'), { target: { value: '-50' } }); fireEvent.click(screen.getByRole('button', { name: 'Apply score adjustment' }));
    expect(await screen.findByText(/explain why/)).toBeInTheDocument(); expect(send).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Reason · required'), { target: { value: 'Correcting a mistaken award' } }); fireEvent.click(screen.getByRole('button', { name: 'Apply score adjustment' }));
    await waitFor(() => expect(send).toHaveBeenCalledWith({ type: 'score.adjust', teamId: 'team-0', deltaPoints: -50, reason: 'Correcting a mistaken award' }));
  });
  it('offers tiebreakers for each overlapping prize place and a finale', () => {
    const props = hostStateCatalogue.find(entry => entry.name === 'Tie at second after last question')!.props;
    expect(prizeTies(props.view!)).toEqual([2, 3]); renderHost(props);
    expect(screen.getByRole('button', { name: 'Run the tiebreaker for 2nd place' })).toHaveClass('host-next-button'); expect(screen.getByRole('button', { name: 'Run the tiebreaker for 3rd place' })).toBeInTheDocument(); expect(screen.getByRole('button', { name: 'Start the finale' })).toHaveClass('show-button-secondary');
  });
  it('reads authoritative score history including the reason, amount and void marker', async () => {
    const props = { ...hostProps(), initialPanel: 'recovery' as const, api: { ...hostProps().api, exportJson: vi.fn().mockResolvedValue({ exportedAt: 1807200000000, scoreLedger: [{ id: 'score-1', teamId: 'team-0', points: 200, reason: 'Exact bid', void: true, createdAt: 1807200000000 }] }) } }; renderHost(props);
    fireEvent.click(screen.getByRole('button', { name: 'Refresh score ledger' }));
    expect(await screen.findByText('The Sleighers · +200 points · Voided')).toBeInTheDocument(); expect(screen.getByText('Exact bid')).toBeInTheDocument(); expect(props.api.exportJson).toHaveBeenCalledWith('ABC234');
  });
  it('confirms resetting and sends the chosen roster policy', async () => {
    const props = { ...hostProps(), initialPanel: 'recovery' as const }; const send = commandSpy(props); renderHost(props);
    fireEvent.click(screen.getByLabelText('Keep the teams and players for another game')); fireEvent.click(screen.getByRole('button', { name: 'Reset for another game' })); expect(send).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toHaveTextContent('Clear the roster too'); fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Reset game' }));
    await waitFor(() => expect(send).toHaveBeenCalledWith({ type: 'game.reset', keepRoster: false }));
  });
});

describe('roster', () => {
  it('shows bots, capacity, connections and blocks moving into a full team', () => {
    renderHost({ ...hostProps(), initialPanel: 'roster' }); expect(screen.getAllByText('Demo')).toHaveLength(3);
    const select = screen.getByLabelText('Move Alex 1 to'); expect(within(select).getByRole('option', { name: /Resting Grinch Face/ })).toBeDisabled(); expect(within(select).getByRole('option', { name: /Naughty Listers/ })).not.toBeDisabled();
  });
  it('confirms a player removal and surfaces a roster refusal', async () => {
    const props = { ...hostProps(), initialPanel: 'roster' as const }; const send = commandSpy(props); send.mockResolvedValue({ ok: false, error: { code: 'NOT_FOUND', message: 'This player has already left.' } }); renderHost(props);
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove player', hidden: true })[0]!); expect(send).not.toHaveBeenCalled(); fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove player' }));
    await waitFor(() => expect(screen.getAllByText('This player has already left.').length).toBeGreaterThan(0));
  });
  it('transfers captaincy during bidding and displays only the acknowledged rejoin link', async () => {
    const props = { ...hostProps(questionFixture('single', 'bidding')), initialPanel: 'roster' as const }; const send = commandSpy(props); renderHost(props);
    fireEvent.click(screen.getAllByRole('button', { name: 'Make captain', hidden: true })[0]!); await waitFor(() => expect(send).toHaveBeenCalledWith({ type: 'captain.set', teamId: 'team-0', playerId: 'player-0-1' }));
    send.mockResolvedValue({ ok: true, data: { rejoin: { playerId: 'player-0-0', rejoinUrl: 'http://192.168.1.40:3000/play/ABC234?rejoinToken=guest-secret', expiresAt: 1807200300000 } } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Get rejoin link', hidden: true })[0]!);
    expect(await screen.findByRole('dialog')).toHaveTextContent('works once'); expect(screen.getByRole('link', { name: 'Open Alex 1’s rejoin link' })).toHaveAttribute('href', expect.stringContaining('rejoinToken=guest-secret'));
  });
  it('offers visible restart guidance beside disconnected bots and keeps remove/add recovery usable', async () => {
    const view = hostFixture(); view.players.filter(player => player.isBot).forEach(player => { player.connected = false; });
    const removeBots = vi.fn().mockResolvedValue({ playerIds: [] }); const addBots = vi.fn().mockResolvedValue({ playerIds: [] });
    const props = { ...hostProps(view), initialPanel: 'roster' as const, api: { ...hostProps().api, removeBots, addBots } };
    const rendered = renderHost(props);
    const links = screen.getAllByRole('link', { name: 'remove simulated players and add them again' });
    expect(links).toHaveLength(3);
    for (const link of links) { expect(link).toBeVisible(); expect(link).toHaveAttribute('href', '#host-simulated-players'); }
    expect(screen.getByText(/Simulated players cannot resume after a server restart/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Remove simulated players' }));
    expect(removeBots).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove simulated players' }));
    await waitFor(() => expect(removeBots).toHaveBeenCalledWith('ABC234'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(addBots).not.toHaveBeenCalled();
    const withoutBots = structuredClone(view); withoutBots.players = withoutBots.players.filter(player => !player.isBot);
    withoutBots.teams.forEach(team => { team.memberIds = team.memberIds.filter(id => withoutBots.players.some(player => player.id === id)); if (!team.memberIds.length) team.captainId = null; });
    rendered.rerender(<HostScreen {...props} view={withoutBots}/>);
    expect(screen.getByRole('status')).toHaveTextContent('Set the count and add them again');
    expect(screen.getByRole('button', { name: 'Remove simulated players' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Simulated player count'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add simulated players' }));
    await waitFor(() => expect(addBots).toHaveBeenCalledWith('ABC234', 3));
  });
  it('explains registration must reopen before adding replacement bots', () => {
    renderHost(hostStateCatalogue.find(entry => entry.name === 'Simulated players disconnected with registration locked')!.props);
    expect(screen.getByText(/Reopen registration above before adding them again/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Reopen registration' })).toBeEnabled();
  });
  it('includes bot recovery beside the offline captain warning on Run show', () => {
    renderHost(hostStateCatalogue.find(entry => entry.name === 'Lobby simulated captain disconnected')!.props);
    expect(screen.getByText(/disconnected simulated players must be removed and added again in Roster/)).toBeVisible();
  });
  it('does not prescribe bot recovery for a disconnected human or a connected bot', () => {
    const view = hostFixture(); view.players[0]!.connected = false;
    renderHost({ ...hostProps(view), initialPanel: 'roster' });
    expect(screen.queryByText(/server restart/)).not.toBeInTheDocument();
  });
});

describe('settings and question bank', () => {
  function chooseGroup(name: string) {
    const groups = within(screen.getByRole('navigation', { name: 'Question groups' }));
    fireEvent.click(groups.getByRole('button', { name }));
  }
  function openDetails(name: string) {
    const button = screen.getByRole('button', { name: 'Details for ' + name });
    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
  }
  it('shows one group at a time and finds products inside backup bundles across all groups', () => {
    const view = hostFixture();
    const cart = view.lineup.backups.find(q => q.type === 'cart')!;
    cart.items[0]!.product.name = 'Gingerbread cups';
    renderHost({ ...hostProps(view), initialPanel: 'questions' });
    expect(screen.getAllByRole('article')).toHaveLength(5);
    expect(screen.queryByRole('region', { name: 'Bank tools' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit product' })).not.toBeInTheDocument();
    const input = screen.getByRole('searchbox', { name: 'Search all questions' });
    fireEvent.change(input, { target: { value: '  GINGERbread  ' } });
    expect(screen.getAllByRole('article')).toHaveLength(1);
    expect(screen.getByRole('article')).toHaveTextContent('Backups');
    expect(screen.queryByRole('button', { name: 'Shuffle' })).not.toBeInTheDocument();
    openDetails(cart.title);
    expect(screen.getByRole('article')).toHaveTextContent('2 × Gingerbread cups');
    fireEvent.change(input, { target: { value: 'no-such-product' } });
    expect(screen.getByText('No matches.')).toBeInTheDocument();
    chooseGroup('Tiebreakers');
    expect(input).toHaveValue('');
    expect(screen.getAllByRole('article')).toHaveLength(view.lineup.tiebreakers.length);
    expect(screen.queryByRole('button', { name: 'Draw' })).not.toBeInTheDocument();
  });
  it.each(['Shuffle', 'Shuffle all', 'Draw'] as const)('submits a single complete order for %s', async action => {
    const view = hostFixture();
    const props = { ...hostProps(view), initialPanel: 'questions' as const };
    const send = commandSpy(props);
    renderHost(props);
    chooseGroup('Carts');
    expect(screen.getAllByRole('article')).toHaveLength(5);
    expect(screen.getByText(/17 in play/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: action }));
    await waitFor(() => expect(screen.getByRole('button', { name: action })).toBeEnabled());
    expect(send).toHaveBeenCalledTimes(1);
    const order = send.mock.calls[0]![0];
    if (order.type !== 'lineup.reorder') throw new Error('Expected one lineup order');
    const before = lineupOrder(view.lineup).questionIds;
    const ids = order.questionIds;
    expect([...ids].sort()).toEqual([...before].sort());
    const { rounds, tiebreakers } = view.lineup;
    const cartStart = rounds[0].questions.length;
    const cartEnd = cartStart + rounds[1].questions.length;
    const officialEnd = rounds.reduce((total, round) => total + round.questions.length, 0);
    const carts = ids.slice(cartStart, cartEnd);
    expect(carts).not.toEqual(before.slice(cartStart, cartEnd));
    if (action === 'Draw') expect(carts).toContain('spare-cart');
    if (action === 'Shuffle') expect(carts.sort()).toEqual(before.slice(cartStart, cartEnd).sort());
    if (action === 'Shuffle all') {
      expect(ids.slice(0, cartStart)).not.toEqual(before.slice(0, cartStart));
      expect(ids.slice(-tiebreakers.length)).not.toEqual(before.slice(-tiebreakers.length));
    } else {
      expect(ids.slice(0, cartStart)).toEqual(before.slice(0, cartStart));
      expect(ids.slice(cartEnd, officialEnd)).toEqual(before.slice(cartEnd, officialEnd));
      expect(ids.slice(-tiebreakers.length)).toEqual(before.slice(-tiebreakers.length));
    }
  });
  it('offers undo only on the acknowledged new lineup and restores all previous IDs', async () => {
    const view = hostFixture();
    const props = { ...hostProps(view), initialPanel: 'questions' as const };
    const send = commandSpy(props);
    const rendered = renderHost(props);
    const before = lineupOrder(view.lineup);
    fireEvent.click(screen.getByRole('button', { name: 'New lineup' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'New lineup' })).toBeEnabled());
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
    const order = send.mock.calls[0]![0];
    if (order.type !== 'lineup.reorder') throw new Error('Expected one lineup order');
    expect(order.questionIds.slice(0, 5)).toContain('spare-single');
    const next = structuredClone(view);
    const groups: ResolvedQuestion[][] = [...next.lineup.rounds.map(round => round.questions), next.lineup.backups, next.lineup.tiebreakers];
    const byId = new Map(groups.flat().map(q => [q.id, q]));
    let index = 0;
    for (const group of groups) {
      for (let i = 0; i < group.length; i++) group[i] = byId.get(order.questionIds[index++]!)!;
    }
    rendered.rerender(<HostScreen {...props} view={next}/>);
    expect(screen.getByRole('button', { name: 'Details for Snow globe' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(send).toHaveBeenNthCalledWith(2, before));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument());
  });
  it('preserves search and expanded details after a refused order', async () => {
    const props = { ...hostProps(), initialPanel: 'questions' as const };
    const send = commandSpy(props);
    send.mockResolvedValueOnce({ ok: false, error: { code: 'CONFLICT', message: 'Lineup changed.' } });
    renderHost(props);
    const input = screen.getByRole('searchbox', { name: 'Search all questions' });
    fireEvent.change(input, { target: { value: 'Snow globe' } });
    openDetails('Snow globe');
    fireEvent.click(screen.getByRole('button', { name: 'New lineup' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Lineup changed.');
    expect(input).toHaveValue('Snow globe');
    expect(screen.getByRole('button', { name: 'Details for Snow globe' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
  });
  it('keeps details and exports available during play but locks edits, imports and randomization', () => {
    renderHost({ ...hostProps(questionFixture('single', 'bidding')), initialPanel: 'questions' });
    expect(screen.getByText('Read only')).toBeInTheDocument();
    openDetails('Keepsake ornament 1');
    expect(screen.getByRole('link', { name: 'Source for Keepsake ornament 1' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Bank' }));
    for (const name of ['New lineup', 'Draw', 'Shuffle', 'Shuffle all', 'Edit product', 'Swap', 'Reload from bank', 'Move Keepsake ornament 1 later']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
    expect(screen.getByLabelText('Import a question bank · JSON file')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Reset bank' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Export this room’s lineup' })).toBeEnabled();
  });
  it('marks flagged and all Same-Day products, including bundles, backups and tiebreakers, with linked reasons', () => {
    const view = hostFixture();
    const single = view.lineup.rounds[0].questions[0]!.product; single.needsRecheck = true;
    const products = [view.lineup.rounds[1].questions[0]!.items[0]!.product, view.lineup.rounds[2].questions[0]!.product, view.lineup.rounds[3].questions[0]!.items[0]!.product, view.lineup.tiebreakers[0]!.product];
    products.forEach(product => { product.retailer = 'Costco Same-Day'; product.needsRecheck = false; });
    products[2]!.needsRecheck = true;
    const backupProduct = view.lineup.backups.find(question => question.type === 'single')!.product;
    backupProduct.retailer = 'Costco Same-Day';
    const regular = view.lineup.rounds[0].questions[1]!.product; regular.retailer = 'Costco';
    renderHost({ ...hostProps(view), initialPanel: 'questions' });
    const flagged = [
      ['Singles', single.name, single],
      ['Carts', view.lineup.rounds[1].questions[0]!.title, products[0]!],
      ['Higher / lower', products[1]!.name, products[1]!],
      ['Showcase', view.lineup.rounds[3].questions[0]!.title, products[2]!],
      ['Tiebreakers', products[3]!.name, products[3]!],
      ['Backups', backupProduct.name, backupProduct],
    ] as const;
    for (const [group, name, product] of flagged) {
      chooseGroup(group);
      expect(screen.getByRole('button', { name: 'Details for ' + name })).toHaveTextContent('Check price');
      openDetails(name);
      const link = screen.getByRole('link', { name: `Source for ${product.name}` });
      expect(link).toHaveAttribute('href', product.sourceUrl);
      const warning = link.closest('p')!;
      expect(warning).toHaveTextContent('Re-check price');
      if (product.needsRecheck) expect(warning).toHaveTextContent('the bank flags this price as unconfirmed');
      if (product.retailer === 'Costco Same-Day') expect(warning).toHaveTextContent('Costco Same-Day delivery pricing needs a local check');
    }
    chooseGroup('Singles');
    openDetails(regular.name);
    expect(screen.getByRole('link', { name: `Source for ${regular.name}` }).closest('.host-product-line')).not.toHaveTextContent('Re-check price');
    openDetails(single.name);
    fireEvent.click(screen.getByRole('button', { name: 'Edit product' }));
    expect(within(screen.getByRole('dialog')).getByRole('link', { name: `Source for ${single.name}` })).toHaveAttribute('href', single.sourceUrl);
    expect(screen.getByRole('dialog')).toHaveTextContent('the bank flags this price as unconfirmed');
  });
  it('locks lobby-only settings and saves only changed top-level fields', async () => {
    const props = { ...hostProps(questionFixture('single', 'bidding')), initialPanel: 'settings' as const }; const send = commandSpy(props); renderHost(props);
    expect(screen.getByLabelText('Maximum teams')).toBeDisabled(); expect(screen.getByLabelText('Players per team')).toBeDisabled(); expect(screen.getByTitle(/locked because the game has started/)).toHaveTextContent('Locked');
    fireEvent.click(screen.getByLabelText('Mute TV sound')); fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    await waitFor(() => expect(send).toHaveBeenCalledWith({ type: 'settings.update', patch: { audio: { volume: 0.8, muted: true } } }));
  });
  it.each([['Christmas music', 'music'], ['Spoken cues', 'announcer'], ['Sound effects', 'effects']] as const)('defaults %s on and saves its switch independently during play', async (label, key) => {
    const props = { ...hostProps(questionFixture('single', 'bidding')), initialPanel: 'settings' as const };
    const send = commandSpy(props);
    renderHost(props);
    const checkbox = screen.getByRole('checkbox', { name: label });
    expect(checkbox).toBeChecked();
    fireEvent.click(checkbox);
    expect(checkbox).not.toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    await waitFor(() => expect(send).toHaveBeenCalledWith({ type: 'settings.update', patch: { audio: { volume: 0.8, muted: false, [key]: false } } }));
  });
  it('keeps the announcer level independent when music goes down and effects are muted', async () => {
    const props = { ...hostProps(), initialPanel: 'settings' as const };
    const send = commandSpy(props);
    renderHost(props);
    const slider = (name: string) => screen.getByRole('slider', { name: name + ' volume' });
    fireEvent.change(slider('Music'), { target: { value: '25' } });
    expect(slider('Master')).toHaveValue('80');
    expect(slider('Voice')).toHaveValue('100');
    fireEvent.change(slider('Voice'), { target: { value: '95' } });
    fireEvent.change(slider('Effects'), { target: { value: '42' } });
    fireEvent.click(screen.getByLabelText('Sound effects'));
    expect(slider('Effects')).toHaveAttribute('aria-valuetext', '42%');
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    await waitFor(() => expect(send).toHaveBeenCalledWith({ type: 'settings.update', patch: { audio: {
      muted: false, volume: .8, musicVolume: .25, announcerVolume: .95, effectsVolume: .42, effects: false,
    } } }));
  });
  it('shows localhost warning and sends a selected LAN address without credentials in URLs', async () => {
    const view = hostFixture(); view.joinUrl = 'http://localhost:3000/play/ABC234'; const props = { ...hostProps(view), initialPanel: 'settings' as const }; const send = commandSpy(props); renderHost(props);
    expect(screen.getAllByRole('alert').some(alert => alert.textContent?.includes('localhost'))).toBe(true);
    fireEvent.change(screen.getByLabelText('Detected LAN addresses'), { target: { value: 'http://10.0.0.40:3000' } }); fireEvent.click(screen.getByRole('button', { name: 'Use this join address' }));
    await waitFor(() => expect(send).toHaveBeenCalledWith({ type: 'settings.update', patch: { publicBaseUrl: 'http://10.0.0.40:3000' } }));
  });
  it('shows every validation issue and never submits an invalid import', async () => {
    const props = { ...hostProps(), initialPanel: 'questions' as const, api: { ...hostProps().api, replaceBank: vi.fn() } }; renderHost(props);
    fireEvent.click(screen.getByRole('button', { name: 'Bank' }));
    upload(screen.getByLabelText('Import a question bank · JSON file'), { schemaVersion: 2, products: 'wrong' });
    const alert = await screen.findByRole('alert'); expect(alert).toHaveTextContent('schemaVersion'); expect(alert).toHaveTextContent('products'); expect(alert).toHaveTextContent('questions'); expect(alert).toHaveTextContent('lineup'); expect(props.api.replaceBank).not.toHaveBeenCalled(); expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
  it('validates a complete bank and requires confirmation before replacing it', async () => {
    const bank = validBank(); const replaceBank = vi.fn().mockResolvedValue({ ok: true }); const props = { ...hostProps(), initialPanel: 'questions' as const, api: { ...hostProps().api, replaceBank } }; renderHost(props);
    fireEvent.click(screen.getByRole('button', { name: 'Bank' }));
    upload(screen.getByLabelText('Import a question bank · JSON file'), bank);
    const dialog = await screen.findByRole('dialog'); expect(dialog).toHaveTextContent('The file is valid'); expect(replaceBank).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Import bank' }));
    await waitFor(() => expect(replaceBank).toHaveBeenCalledWith(bank));
  });
  it('uploads an image and uses the returned filename only when saving the product', async () => {
    const uploadImage = vi.fn().mockResolvedValue({ filename: 'stored-image.webp' }); const props = { ...hostProps(), initialPanel: 'questions' as const, api: { ...hostProps().api, uploadImage } }; const send = commandSpy(props); renderHost(props);
    openDetails('Keepsake ornament 1');
    fireEvent.click(screen.getByRole('button', { name: 'Edit product' }));
    fireEvent.change(screen.getByLabelText('Upload a product image'), { target: { files: [{ name: 'picture.webp', type: 'image/webp', arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer }] } });
    await waitFor(() => expect(screen.getByLabelText('Local image filename')).toHaveValue('stored-image.webp')); expect(send).not.toHaveBeenCalled();
    expect(uploadImage).toHaveBeenCalledWith({ field: 'image', filename: 'picture.webp', mimeType: 'image/webp', bytes: new Uint8Array([1, 2, 3]) });
    fireEvent.click(screen.getByRole('button', { name: 'Save product' })); await waitFor(() => expect(send).toHaveBeenCalledWith(expect.objectContaining({ patch: expect.objectContaining({ image: 'stored-image.webp' }) })));
  });
  it('reorders within a round and swaps with a matching backup', async () => {
    const props = { ...hostProps(), initialPanel: 'questions' as const }; const send = commandSpy(props); renderHost(props);
    fireEvent.click(screen.getByRole('button', { name: 'Move Keepsake ornament 1 later' })); await waitFor(() => expect(send).toHaveBeenCalledWith({ type: 'lineup.move', questionId: 'single-0', toIndex: 1 }));
    openDetails('Keepsake ornament 1');
    const select = screen.getByLabelText('Backup for Keepsake ornament 1'); expect(within(select).queryByRole('option', { name: 'Christmas breakfast 1' })).not.toBeInTheDocument(); fireEvent.change(select, { target: { value: 'spare-single' } }); fireEvent.submit(select.closest('form')!);
    await waitFor(() => expect(send).toHaveBeenCalledWith({ type: 'lineup.swap', questionId: 'single-0', backupQuestionId: 'spare-single' }));
  });
  it('edits a product price using shared cents parsing and preserves its retailer', async () => {
    const props = { ...hostProps(), initialPanel: 'questions' as const }; const send = commandSpy(props); renderHost(props);
    openDetails('Keepsake ornament 1');
    fireEvent.click(screen.getByRole('button', { name: 'Edit product' }));
    fireEvent.change(screen.getByLabelText('Actual regular retail price'), { target: { value: '42.50' } }); fireEvent.click(screen.getByRole('button', { name: 'Save product' }));
    await waitFor(() => expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'lineup.editProduct', productId: 'ornament-0', patch: expect.objectContaining({ priceCents: 4250, retailer: 'The Christmas Shop' }) })));
    expect(hostCommandSchema.safeParse({ ...send.mock.calls[0]![0], commandId: 'test' }).success).toBe(true);
  });
  it('confirms bank reset and reload separately', async () => {
    const resetBank = vi.fn().mockResolvedValue({}); const props = { ...hostProps(), initialPanel: 'questions' as const, api: { ...hostProps().api, resetBank } }; const send = commandSpy(props); renderHost(props);
    fireEvent.click(screen.getByRole('button', { name: 'Bank' }));
    fireEvent.click(screen.getByRole('button', { name: 'Reset bank' })); expect(resetBank).not.toHaveBeenCalled(); fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Reset bank' })); await waitFor(() => expect(resetBank).toHaveBeenCalledTimes(1)); expect(send).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Reload from bank' }));
    expect(send).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Reload lineup' }));
    await waitFor(() => expect(send).toHaveBeenCalledWith({ type: 'lineup.reload' }));
  });
});

describe('sign-in', () => {
  it('shows wrong-password and rate-limit messages without placing a password in the page or URL', async () => {
    const onLogin = vi.fn().mockRejectedValue(Object.assign(new Error('Too many sign-in attempts.'), { code: 'RATE_LIMITED' })); renderHost({ ...hostProps(null), signedIn: false, onLogin });
    fireEvent.change(screen.getByLabelText('Host password'), { target: { value: 'private-password' } }); fireEvent.submit(screen.getByLabelText('Host password').closest('form')!);
    const alert = await screen.findByRole('alert'); expect(alert).toHaveTextContent('Please wait before trying again'); expect(alert).toHaveTextContent('restart the server for the fastest recovery'); expect(alert).toHaveTextContent('held in server memory'); expect(onLogin).toHaveBeenCalledWith('private-password'); expect(document.title).not.toContain('private-password'); expect(window.location.href).not.toContain('private-password');
  });
});
