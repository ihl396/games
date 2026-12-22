import { useEffect, useState } from 'react';
import type { DisplayView, PublicTeam } from '../../../shared/src';
import { Confetti, Podium } from '../core';
import './winners.css';

type Place = 1 | 2 | 3;
const ordinal = (place: Place) => `${place}${place === 1 ? 'st' : place === 2 ? 'nd' : 'rd'}`;
function winnersAt(view: DisplayView, place: Place) {
  return view.leaderboard.filter(entry => entry.rank === place).flatMap(entry => {
    const team = view.teams.find(team => team.id === entry.teamId);
    return team ? [{ team, points: entry.totalPoints }] : [];
  });
}

function WinnerCard({ view, place, team, points }: { view: DisplayView; place: Place; team: PublicTeam; points: number }) {
  const members = team.memberIds.flatMap(id => {
    const player = view.players.find(member => member.id === id);
    return player ? [player.name] : [];
  });
  const prize = view.settings.prizes.find(prize => prize.place === place)?.name ?? '';
  return <Podium place={place} team={team} points={points} prize={prize}>
    <p className="tv-medal-members">{members.join(' · ')}</p>
  </Podium>;
}

/** Earlier places remain on their steps when the champions take the centre. */
export function Winners({ view, place, selected }: { view: DisplayView; place: Place; selected?: number }) {
  const winners = winnersAt(view, place);
  const [current, setPage] = useState(0);
  const podiumPlaces = [2, 1, 3] as const;
  const pageCount = place === 1
    ? Math.max(1, ...podiumPlaces.map(rank => winnersAt(view, rank).length))
    : Math.max(1, Math.ceil(winners.length / 3));
  const page = (selected ?? current) % pageCount;
  useEffect(() => {
    if (selected !== undefined || pageCount <= 1) return;
    const interval = setInterval(() => setPage(page => (page + 1) % pageCount), 9000);
    return () => clearInterval(interval);
  }, [pageCount, selected]);
  return <section className="tv-medal-reveal" data-place={place}>
    <header className="tv-medal-heading">
      <p className="tv-kicker">{place === 1 ? 'Our Christmas champions' : 'A big Christmas cheer for…'}</p>
      <h1>{winners.length > 1 ? 'Shared ' : ''}{ordinal(place)} place!</h1>
    </header>
    {place === 1 ? <div className="tv-championship-podium" aria-label="The three prize places">
      {podiumPlaces.map(rank => {
        const teams = winnersAt(view, rank);
        const index = teams.length ? page % teams.length : 0;
        const winner = teams[index];
        return <div className="tv-medal-step" data-place={rank} key={rank}>
          {winner ? <>
            <WinnerCard view={view} place={rank} {...winner}/>
            {teams.length > 1 && <p className="tv-medal-page">Shared {ordinal(rank)} · Team {index + 1} of {teams.length}</p>}
          </> : <div className="tv-medal-empty"><strong>{ordinal(rank)}</strong><p>No team in this place</p></div>}
        </div>;
      })}
    </div> : <div className="tv-medal-cards" data-count={Math.min(winners.length, 3)}>
      {winners.slice(page * 3, page * 3 + 3).map(winner => <WinnerCard key={winner.team.id} view={view} place={place} {...winner}/>)}
    </div>}
    {place !== 1 && winners.length > 1 && <p className="tv-medal-shared">{winners.length} teams share this place and prize.{pageCount > 1 && ` Teams ${page * 3 + 1}–${Math.min(page * 3 + 3, winners.length)} of ${winners.length}`}</p>}
    <Confetti burstKey={`${place}:${page}`}/>
  </section>;
}
