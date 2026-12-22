import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { PublicRoomResponse } from '../../../shared/src/rest';
import { RestError } from '../core';
import { JoinScreen } from './index';
import { joinStateCatalogue } from './catalogue';

const room: PublicRoomResponse = { roomCode: 'ABC234', phase: 'lobby', registrationOpen: true, teams: [], canCreateTeam: true };
function setup(patch = {}) {
  const props = { lookup: vi.fn(async () => room), continueToRoom: vi.fn(), hasSession: vi.fn(() => false), ...patch };
  render(<JoinScreen {...props}/>);
  return props;
}
async function submit(code = ' ab c 234 ') {
  fireEvent.change(screen.getByLabelText('Room code'), { target: { value: code } });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Join the party' })));
}
describe('join page', () => {
  it.each(joinStateCatalogue)('renders catalogue: $name', ({ props }) => {
    const { container } = render(<JoinScreen {...props}/>);
    expect(screen.getByRole('textbox', { name: 'Room code' })).toBeInTheDocument();
    expect(container.querySelector('.show-theme')).toHaveClass('show-phone');
    expect(screen.getByText('The Price Is Right: Christmas Edition', { selector: 'p' })).toBeVisible();
    expect(document.title).toBe('The Price Is Right: Christmas Edition');
  });
  it('normalizes spaces and case and checks the public endpoint before navigating', async () => {
    const props = setup(); await submit();
    expect(props.lookup).toHaveBeenCalledWith('ABC234');
    expect(props.continueToRoom).toHaveBeenCalledWith('ABC234');
  });
  it('rejects malformed codes without a request', async () => {
    const props = setup(); await submit('abc0');
    expect(props.lookup).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('six-character room code');
  });
  it('explains unknown rooms', async () => {
    const props = setup({ lookup: vi.fn(async () => { throw new RestError({ code: 'ROOM_NOT_FOUND', message: 'Room not found.' }, 404); }) });
    await submit(); expect(props.continueToRoom).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('Check the code on the TV');
  });
  it('shows registration closed and permits an explicit recheck', async () => {
    const lookup = vi.fn().mockResolvedValueOnce({ ...room, registrationOpen: false }).mockResolvedValueOnce(room);
    const props = setup({ lookup }); await submit();
    expect(props.continueToRoom).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'Registration is closed' })).toBeVisible();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Check again' })));
    expect(props.continueToRoom).toHaveBeenCalledWith('ABC234');
  });
  it('lets a saved session resume when registration is closed', async () => {
    const props = setup({ lookup: vi.fn(async () => ({ ...room, registrationOpen: false })), hasSession: () => true });
    await submit(); expect(props.continueToRoom).toHaveBeenCalledWith('ABC234');
  });
  it('shows network failures and prevents repeat requests while checking', async () => {
    let reject!: (error: Error) => void;
    const lookup = vi.fn(() => new Promise<PublicRoomResponse>((_, fail) => { reject = fail; }));
    setup({ lookup }); await submit();
    expect(screen.getByRole('button', { name: /Finding your party/ })).toBeDisabled();
    await act(async () => reject(new Error('offline')));
    expect(screen.getByRole('alert')).toHaveTextContent('Check your Wi-Fi');
    expect(lookup).toHaveBeenCalledOnce();
  });
});
