import { act, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DisplayView } from '../../../shared/src';
import { ShowTheme } from '../core';
import { displayStateCatalogue } from './catalogue';
import { Winners } from './winners';

function finalView() {
  return structuredClone(displayStateCatalogue.find(entry => entry.name === 'final / first')!.props.view) as DisplayView;
}
afterEach(() => vi.useRealTimers());

describe('the championship podium', () => {
  it('retains second and third beside the champions, including members, scores and prizes', () => {
    const view = finalView();
    render(<ShowTheme reducedMotion><Winners view={view} place={1}/></ShowTheme>);
    const podium = screen.getByLabelText('The three prize places');
    for (const place of [1, 2, 3]) {
      const entry = view.leaderboard.find(entry => entry.rank === place)!;
      const team = view.teams.find(team => team.id === entry.teamId)!;
      const card = within(podium).getByRole('region', { name: `Place ${place}: ${team.name}` });
      expect(card).toHaveTextContent(`${entry.totalPoints} points`);
      expect(card).toHaveTextContent(view.settings.prizes.find(prize => prize.place === place)!.name);
      for (const member of view.players.filter(player => team.memberIds.includes(player.id))) expect(card).toHaveTextContent(member.name);
    }
    expect(document.querySelector('.show-confetti')).toBeInTheDocument();
  });
  it('cycles tied champions while retaining the other prize places', () => {
    vi.useFakeTimers();
    const view = finalView();
    view.leaderboard[3]!.rank = 1;
    render(<ShowTheme reducedMotion><Winners view={view} place={1}/></ShowTheme>);
    expect(screen.getByText('Shared 1st · Team 1 of 2')).toBeVisible();
    act(() => vi.advanceTimersByTime(9000));
    expect(screen.getByText('Shared 1st · Team 2 of 2')).toBeVisible();
    const secondChampion = view.teams.find(team => team.id === view.leaderboard[3]!.teamId)!;
    expect(screen.getByRole('region', { name: `Place 1: ${secondChampion.name}` })).toBeVisible();
    expect(screen.getAllByRole('region')).toHaveLength(3);
  });
});
