import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { FINAL_STEPS, type FinalStep } from '../../../shared/src/constants';
import type { PlayerView } from '../../../shared/src/views';
import { catalogueProps, catalogueQuestion, playerStateCatalogue } from './catalogue';
import { PlayerScreen } from './screen';

type FinaleStep = FinalStep | 'ended';
interface RevealExpectation {
  step: FinaleStep;
  places: number[];
  awards: boolean;
  standings: boolean;
}
const reveals: RevealExpectation[] = [
  { step: 'intro', places: [], awards: false, standings: false },
  { step: 'third', places: [3], awards: false, standings: false },
  { step: 'second', places: [2, 3], awards: false, standings: false },
  { step: 'first', places: [1, 2, 3], awards: false, standings: false },
  { step: 'awards', places: [1, 2, 3], awards: true, standings: false },
  { step: 'standings', places: [1, 2, 3, 4], awards: true, standings: true },
  { step: 'ended', places: [1, 2, 3, 4], awards: true, standings: true },
];
const teams = [
  { name: 'winner', rank: 1 },
  { name: 'runner-up', rank: 2 },
  { name: 'third-place', rank: 3 },
  { name: 'shared place', rank: 3 },
  { name: 'no prize', rank: 4 },
];

function finaleView(step: FinaleStep, team: string): PlayerView {
  const name = step === 'ended' ? `Ended / ${team}` : `Final / ${step} / ${team}`;
  const view = playerStateCatalogue.find(entry => entry.name === name)?.props.view;
  if (!view) throw new Error(`Missing finale catalogue entry: ${name}`);
  return view;
}

function expectReveals(view: PlayerView, expected: RevealExpectation) {
  const finale = screen.getByRole('region', { name: 'Finale' });
  const own = view.leaderboard.find(entry => entry.teamId === view.ownTeam?.teamId);
  const revealed = !!own && expected.places.includes(own.rank);
  if (revealed) {
    expect(within(finale).getByText(`place ${own.rank}`)).toBeVisible();
    expect(finale).toHaveTextContent(`${own.totalPoints} points`);
    expect(within(finale).queryByText('Eyes on the TV')).not.toBeInTheDocument();
  } else {
    expect(finale).not.toHaveTextContent(/Your team finished|place \d|Your prize|No podium prize/);
    if (!expected.standings) expect(within(finale).getByRole('heading', { name: 'Eyes on the TV' })).toBeVisible();
  }
  for (const prize of view.settings.prizes) {
    if (revealed && prize.place === own?.rank) expect(within(finale).getByText(prize.name)).toBeVisible();
    else expect(document.body).not.toHaveTextContent(prize.name);
  }
  if (revealed && own.rank > 3) expect(finale).toHaveTextContent('No podium prize this time');
  else expect(document.body).not.toHaveTextContent('No podium prize this time');

  const ownAwards = view.final?.awards.filter(award => award.teamIds.includes(view.ownTeam?.teamId ?? '')) ?? [];
  for (const award of view.final?.awards ?? []) {
    if (expected.awards && ownAwards.includes(award)) expect(within(finale).getByRole('heading', { name: award.title })).toBeVisible();
    else expect(document.body).not.toHaveTextContent(award.title);
  }
  expect(within(finale).queryAllByText('Your team’s award')).toHaveLength(expected.awards ? ownAwards.length : 0);

  if (expected.standings) {
    expect(within(finale).getByRole('heading', { name: 'Standings' })).toBeVisible();
    const rows = within(finale).getAllByRole('listitem');
    expect(rows).toHaveLength(view.leaderboard.length);
    for (const [index, standing] of view.leaderboard.entries()) {
      const row = rows[index]!;
      expect(row).toHaveTextContent(view.teams.find(team => team.id === standing.teamId)!.name);
      expect(within(row).getByText(String(standing.rank), { exact: true })).toBeVisible();
      expect(row).toHaveTextContent(`${standing.totalPoints} points`);
      if (standing.teamId === view.ownTeam?.teamId) expect(row).toHaveAttribute('aria-current', 'true');
      else expect(row).not.toHaveAttribute('aria-current');
    }
  } else {
    expect(document.body).not.toHaveTextContent('Standings');
    expect(within(finale).queryByRole('list')).not.toBeInTheDocument();
    for (const team of view.teams.filter(team => team.id !== view.ownTeam?.teamId)) expect(document.body).not.toHaveTextContent(team.name);
  }
}

describe('phone finale follows the TV', () => {
  it('catalogues every finale step for each placing, including a shared place and no prize', () => {
    expect(reveals.map(reveal => reveal.step)).toEqual([...FINAL_STEPS, 'ended']);
    for (const { step } of reveals) {
      for (const { name, rank } of teams) {
        const view = finaleView(step, name);
        expect(view.phase).toBe(step === 'ended' ? 'ended' : 'final');
        expect(view.final?.step).toBe(step === 'ended' ? 'standings' : step);
        expect(view.leaderboard.find(entry => entry.teamId === view.ownTeam?.teamId)?.rank).toBe(rank);
        expect(view.final?.awards.some(award => award.teamIds.includes(view.ownTeam!.teamId))).toBe(true);
        if (name === 'shared place') expect(view.leaderboard.filter(entry => entry.rank === rank)).toHaveLength(2);
      }
    }
  });

  describe.each(reveals)('$step snapshot', expected => {
    it.each(teams)('shows only announced results for $name', ({ name }) => {
      const view = finaleView(expected.step, name);
      render(<PlayerScreen {...catalogueProps(view)}/>);
      expectReveals(view, expected);
    });
  });

  it.each(teams)('follows live snapshots and resets suspense for $name', ({ name }) => {
    const { rerender } = render(<PlayerScreen {...catalogueProps(finaleView('intro', name))}/>);
    for (const expected of [...reveals, reveals[0]!]) {
      const view = finaleView(expected.step, name);
      rerender(<PlayerScreen {...catalogueProps(view)}/>);
      expectReveals(view, expected);
    }
  });

  it.each([1, 2, 3])('reveals every team sharing place %i at that place’s step', rank => {
    const base = finaleView('intro', 'no prize');
    // Put the tied teammate first in the array: the ceremony follows rank, not array position.
    const tied = base.leaderboard.find(entry => entry.rank === rank)!;
    const leaderboard = [
      { teamId: 'homies', rank, totalPoints: tied.totalPoints },
      ...base.leaderboard.filter(entry => entry.teamId !== 'homies').map(entry => entry.rank > rank ? { ...entry, rank: entry.rank + 1 } : entry),
    ];
    const { rerender } = render(<PlayerScreen {...catalogueProps(base)}/>);
    for (const teamId of ['homies', tied.teamId]) {
      for (const expected of reveals.filter(reveal => reveal.step !== 'ended')) {
        const team = base.teams.find(team => team.id === teamId)!;
        const view: PlayerView = {
          ...base, playerId: team.captainId!, leaderboard,
          teams: base.teams.map(team => team.id === 'homies' ? { ...team, totalPoints: tied.totalPoints } : team),
          ownTeam: { teamId, lockedBid: null, suggestions: [], canClaimCaptain: false },
          final: { ...base.final!, step: expected.step as FinalStep },
        };
        rerender(<PlayerScreen {...catalogueProps(view)}/>);
        expectReveals(view, expected);
      }
    }
  });

  it('keeps a team outside the podium in suspense during awards even when it wins no awards', () => {
    const base = finaleView('awards', 'no prize');
    const view = { ...base, final: { ...base.final!, awards: [] } };
    render(<PlayerScreen {...catalogueProps(view)}/>);
    expectReveals(view, reveals[4]!);
  });

  it('keeps suspense if the finale details are unavailable', () => {
    const view = { ...finaleView('intro', 'winner'), final: null };
    render(<PlayerScreen {...catalogueProps(view)}/>);
    expectReveals(view, reveals[0]!);
  });

  it.each(FINAL_STEPS)('shows all results when ended even if the last ceremony step was %s', step => {
    const view: PlayerView = { ...finaleView(step, 'no prize'), phase: 'ended' };
    render(<PlayerScreen {...catalogueProps(view)}/>);
    expectReveals(view, reveals[6]!);
    expect(screen.getByRole('heading', { name: 'Thanks for playing!' })).toBeVisible();
  });

  it('keeps previously public standings available before the finale, then clears them at intro', () => {
    const base = finaleView('intro', 'winner');
    const { rerender } = render(<PlayerScreen {...catalogueProps({ ...base, phase: 'leaderboard', final: null })}/>);
    expect(screen.getByRole('heading', { name: 'Standings' })).toBeVisible();
    rerender(<PlayerScreen {...catalogueProps({ ...base, phase: 'question', final: null, activeQuestion: catalogueQuestion('single', 'results') })}/>);
    expect(screen.getByRole('heading', { name: 'Standings' })).toBeVisible();
    rerender(<PlayerScreen {...catalogueProps(base)}/>);
    expectReveals(base, reveals[0]!);
  });
});
