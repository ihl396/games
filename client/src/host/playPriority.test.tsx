import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { HostView } from '../../../shared/src/views';
import { hostProps, hostStateCatalogue, questionFixture } from './catalogue';
import type { HostScreenProps } from './model';
import { HostScreen } from './screen';

function catalogueView(name: string): HostView {
  return structuredClone(hostStateCatalogue.find(entry => entry.name === name)!.props.view!);
}
function renderView(view: HostView) {
  const props = hostProps(view);
  const send = vi.fn<HostScreenProps['send']>().mockResolvedValue({ ok: true });
  props.send = send;
  return { ...render(<HostScreen {...props}/>), props, send };
}
function primary(label: string) {
  const button = within(screen.getByRole('region', { name: 'Live show controls' })).getByRole('button', { name: label });
  expect(button).toHaveClass('host-next-button');
  return button;
}

describe('prize tie priority', () => {
  it.each([
    ['Tie at first after last question', 1, '1st'],
    ['Tie at second after last question', 2, '2nd'],
    ['Tie at third after last question', 3, '3rd'],
  ] as const)('makes sudden death the next step for %s', async (name, place, ordinal) => {
    const { send } = renderView(catalogueView(name));
    const button = primary(`Run the tiebreaker for ${ordinal} place`);
    expect(screen.getByRole('button', { name: 'Start the finale' })).toHaveClass('show-button-secondary');
    fireEvent.click(button);
    await waitFor(() => expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'tiebreaker.start', place }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('prioritizes the highest of separate tied groups and names every shared prize before confirming', async () => {
    const view = catalogueView('Tie at first after last question');
    view.teams[1]!.name = 'Naughty Listers';
    view.leaderboard[3]!.rank = 3;
    view.leaderboard[3]!.totalPoints = view.leaderboard[2]!.totalPoints;
    view.teams[3]!.totalPoints = view.teams[2]!.totalPoints;
    const { send } = renderView(view);
    primary('Run the tiebreaker for 1st place');
    expect(screen.getByRole('button', { name: 'Run the tiebreaker for 3rd place' })).toHaveClass('show-button-secondary');
    fireEvent.click(screen.getByRole('button', { name: 'Start the finale' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('The Sleighers and Naughty Listers will share 1st place and its prize.');
    expect(dialog).toHaveTextContent('Jingle Bell Rockers and The Ho Ho Homies will share 3rd place and its prize.');
    expect(dialog).not.toHaveTextContent('share 2nd place');
    expect(send).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(send).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Start the finale' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Start the finale with shared places' }));
    await waitFor(() => expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'final.start' }));
  });

  it('describes a tie spanning second and third as one shared second-place prize', () => {
    const { send } = renderView(catalogueView('Tie at second after last question'));
    fireEvent.click(screen.getByRole('button', { name: 'Start the finale' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Resting Grinch Face and Jingle Bell Rockers will share 2nd place and its prize.');
    expect(dialog).not.toHaveTextContent('share 3rd place');
    expect(send).not.toHaveBeenCalled();
  });

  it('offers another sudden-death question while tied, then accepts resolved ranks even with equal points', async () => {
    const { props, send, rerender } = renderView(catalogueView('Tie at first after last question'));
    fireEvent.click(primary('Run the tiebreaker for 1st place'));
    await waitFor(() => expect(primary('Run the tiebreaker for 1st place')).toBeEnabled());
    const repeated = catalogueView('Tie remains after sudden death');
    rerender(<HostScreen {...props} view={repeated}/>);
    fireEvent.click(primary('Run the tiebreaker for 1st place'));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send.mock.calls).toEqual([[{ type: 'tiebreaker.start', place: 1 }], [{ type: 'tiebreaker.start', place: 1 }]]);
    await waitFor(() => expect(primary('Run the tiebreaker for 1st place')).toBeEnabled());
    const resolved = structuredClone(repeated);
    resolved.leaderboard[1]!.rank = 2;
    resolved.phase = 'leaderboard'; resolved.activeQuestion = null;
    resolved.legalCommands = resolved.legalCommands.filter(type => type !== 'leaderboard.show');
    rerender(<HostScreen {...props} view={resolved}/>);
    expect(screen.queryByRole('button', { name: /Run the tiebreaker/ })).not.toBeInTheDocument();
    fireEvent.click(primary('Start the finale'));
    await waitFor(() => expect(send).toHaveBeenLastCalledWith({ type: 'final.start' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it.each([false, true])('offers a neutral shared-place path when the pool is used (invalidated: %s)', async invalidated => {
    const view = catalogueView('Tiebreaker pool exhausted · shared places');
    if (invalidated) {
      view.history.forEach(entry => { if (entry.question.type === 'tiebreaker') entry.invalidated = true; });
      view.tiebreakResults = []; view.activeQuestion = null; view.phase = 'leaderboard';
      view.legalCommands = view.legalCommands.filter(type => type !== 'leaderboard.show');
    }
    const { send } = renderView(view);
    expect(screen.getByText(/No unused tiebreaker questions remain/)).toHaveClass('host-note');
    expect(screen.getByText(/No unused tiebreaker questions remain/)).not.toHaveClass('host-warning');
    expect(screen.queryByRole('button', { name: /Run the tiebreaker/ })).not.toBeInTheDocument();
    fireEvent.click(primary('Start the finale with shared places'));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('The Sleighers and Resting Grinch Face will share 1st place and its prize.');
    const confirm = within(dialog).getByRole('button', { name: 'Start the finale with shared places' });
    expect(confirm).toHaveClass('show-button-primary');
    expect(confirm).not.toHaveClass('show-button-danger');
    expect(send).not.toHaveBeenCalled();
    fireEvent.click(confirm);
    await waitFor(() => expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'final.start' }));
  });

  it('does not offer a tiebreaker when the authoritative command is unavailable', async () => {
    const view = catalogueView('Tie at first after last question');
    view.legalCommands = view.legalCommands.filter(type => type !== 'tiebreaker.start');
    const { send } = renderView(view);
    expect(screen.queryByRole('button', { name: /Run the tiebreaker/ })).not.toBeInTheDocument();
    fireEvent.click(primary('Show the standings'));
    await waitFor(() => expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'leaderboard.show' }));
  });

  it('keeps normal show progression before the official questions are finished', async () => {
    const view = questionFixture('single', 'results');
    view.leaderboard[1]!.rank = 1; view.leaderboard[1]!.totalPoints = view.leaderboard[0]!.totalPoints;
    view.teams[1]!.totalPoints = view.teams[0]!.totalPoints;
    const { send } = renderView(view);
    fireEvent.click(primary('Show the standings'));
    await waitFor(() => expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'leaderboard.show' }));
    expect(screen.queryByRole('button', { name: 'Start the finale' })).not.toBeInTheDocument();
  });
});

const secondChanceStates = [
  ['All over · rebid offered', 'Reveal the bids', 'bids.reveal'],
  ['All over · bids revealed, second chance', 'Reveal the price', 'price.reveal'],
] as const;

describe('all-over second chance priority', () => {
  it.each(secondChanceStates)('starts a rebid as the dominant action in %s', async (name, revealLabel) => {
    const { send } = renderView(catalogueView(name));
    expect(screen.getByRole('button', { name: revealLabel })).toHaveClass('show-button-secondary');
    fireEvent.click(primary('Give everyone a second chance'));
    await waitFor(() => expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'rebid.start' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it.each(secondChanceStates)('requires an explicit decision before revealing in %s', async (name, revealLabel, type) => {
    const { send } = renderView(catalogueView(name));
    fireEvent.click(screen.getByRole('button', { name: revealLabel }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Nobody will score on this question.');
    expect(send).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(send).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: revealLabel }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Reveal without a rebid' }));
    await waitFor(() => expect(send).toHaveBeenCalledExactlyOnceWith({ type }));
  });

  it.each(secondChanceStates)('reveals normally on attempt two in %s', async (name, revealLabel, type) => {
    const view = catalogueView(name);
    view.activeQuestion!.attempt = 2;
    view.legalCommands = view.legalCommands.filter(command => command !== 'rebid.start');
    const { send } = renderView(view);
    expect(screen.queryByRole('button', { name: 'Give everyone a second chance' })).not.toBeInTheDocument();
    fireEvent.click(primary(revealLabel));
    await waitFor(() => expect(send).toHaveBeenCalledExactlyOnceWith({ type }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
