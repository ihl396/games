import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { credentials, type SessionHookOptions } from '../core';
import { fakeFetch, socketHarness, TEST_NOW, TEST_TOKEN } from '../core/testing/fakes';
import HostPage from './index';
import { hostFixture } from './catalogue';

const transport = vi.hoisted(() => ({ factory: vi.fn() }));
vi.mock('../core', async importOriginal => {
  const actual = await importOriginal<typeof import('../core')>();
  const now = () => 1_800_000_000_000;
  return { ...actual, useHostSession: (room: string, options: SessionHookOptions) => actual.useHostSession(room, { ...options, socketFactory: transport.factory, now }) };
});
let rest: ReturnType<typeof fakeFetch>;
let sockets: ReturnType<typeof socketHarness>;
beforeEach(() => {
  localStorage.clear(); credentials.clearHostToken();
  rest = fakeFetch(); sockets = socketHarness(); transport.factory.mockImplementation(sockets.factory);
  vi.stubGlobal('fetch', rest.fetcher);
});
afterEach(() => { vi.unstubAllGlobals(); });
function respondRooms() {
  rest.respond({ rooms: [{ roomCode: 'ABC234', phase: 'lobby', registrationOpen: true, teamCount: 0, playerCount: 0, createdAt: TEST_NOW, updatedAt: TEST_NOW }] });
  rest.respond({ lanBaseUrls: ['http://192.168.1.40:3000'], publicBaseUrl: 'http://192.168.1.40:3000' });
}

describe('thin host route', () => {
  it('logs in, remembers the token and room, and resumes directly after a remount', async () => {
    rest.respond({ hostToken: TEST_TOKEN }); respondRooms();
    const rendered = render(<HostPage/>);
    fireEvent.change(screen.getByLabelText('Host password'), { target: { value: 'party-password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    const openRoom = await screen.findByRole('button', { name: 'Open ABC234' }); respondRooms(); fireEvent.click(openRoom);
    await waitFor(() => expect(sockets.sockets).toHaveLength(1));
    expect(sockets.auths[0]).toEqual({ role: 'host', roomCode: 'ABC234', hostToken: TEST_TOKEN });
    act(() => { sockets.sockets[0]!.establish(); sockets.sockets[0]!.serverEmit('state', hostFixture()); });
    expect(await screen.findByRole('button', { name: 'Start the show' })).toBeEnabled();
    expect(credentials.getHostToken()).toBe(TEST_TOKEN);
    expect(rest.requests[0]!.init.body).toBe(JSON.stringify({ password: 'party-password' }));
    expect(new Headers(rest.requests[1]!.init.headers).get('Authorization')).toBe(`Bearer ${TEST_TOKEN}`);
    expect(rest.requests.every(request => !request.url.includes(TEST_TOKEN))).toBe(true);
    rendered.unmount(); respondRooms(); render(<HostPage/>);
    await waitFor(() => expect(sockets.sockets).toHaveLength(2));
    expect(screen.queryByLabelText('Host password')).not.toBeInTheDocument();
    act(() => { sockets.sockets[1]!.establish(); sockets.sockets[1]!.serverEmit('state', hostFixture()); });
    expect(await screen.findByRole('button', { name: 'Start the show' })).toBeInTheDocument();
  });
  it('shows a rejected host credential while returning to the sign-in form', async () => {
    credentials.setHostToken(TEST_TOKEN); localStorage.setItem('christmas-price-party:host:selected-room', 'ABC234'); respondRooms();
    render(<HostPage/>); await waitFor(() => expect(sockets.sockets).toHaveLength(1));
    act(() => sockets.sockets[0]!.serverEmit('connect_error', Object.assign(new Error('Rejected'), { data: { code: 'UNAUTHORIZED', message: 'This host token has expired. Please sign in again.' } })));
    expect(await screen.findByLabelText('Host password')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('This host token has expired. Please sign in again.'); expect(credentials.getHostToken()).toBeNull();
  });
  it('creates a room, immediately refreshes the list, and retains it if the return refresh fails', async () => {
    credentials.setHostToken(TEST_TOKEN); rest.respond({ rooms: [] }); rest.respond({ lanBaseUrls: [], publicBaseUrl: 'http://localhost:3000' });
    render(<HostPage/>); await screen.findByText('No rooms yet.');
    rest.respond({ roomCode: 'ABC234' }); respondRooms(); fireEvent.click(screen.getByRole('button', { name: 'Create a room' }));
    await waitFor(() => expect(sockets.auths).toHaveLength(1));
    expect(sockets.auths[0]).toMatchObject({ roomCode: 'ABC234', hostToken: TEST_TOKEN });
    expect(rest.requests[2]!.init.method).toBe('POST');
    await waitFor(() => expect(rest.requests.filter(request => request.url === '/api/rooms' && request.init.method === 'GET')).toHaveLength(2));
    act(() => { sockets.sockets[0]!.establish(); sockets.sockets[0]!.serverEmit('state', hostFixture()); });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Start the show' })).toBeEnabled());
    rest.respond({ error: { code: 'INTERNAL', message: 'Rooms are temporarily unavailable.' } }, 500);
    rest.respond({ lanBaseUrls: [], publicBaseUrl: 'http://localhost:3000' });
    fireEvent.click(screen.getByRole('button', { name: 'Rooms' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Rooms are temporarily unavailable.');
    expect(screen.getByRole('button', { name: 'Open ABC234' })).toBeInTheDocument();
    expect(screen.queryByText('No rooms yet.')).not.toBeInTheDocument();
  });
  it('refreshes room counts and registration automatically when returning to Rooms', async () => {
    credentials.setHostToken(TEST_TOKEN); localStorage.setItem('christmas-price-party:host:selected-room', 'ABC234'); respondRooms();
    render(<HostPage/>); await waitFor(() => expect(sockets.sockets).toHaveLength(1));
    act(() => { sockets.sockets[0]!.establish(); sockets.sockets[0]!.serverEmit('state', hostFixture()); });
    rest.respond({ rooms: [{ roomCode: 'ABC234', phase: 'round_intro', registrationOpen: false, teamCount: 6, playerCount: 22, createdAt: TEST_NOW, updatedAt: TEST_NOW + 60000 }] });
    rest.respond({ lanBaseUrls: ['http://192.168.1.40:3000'], publicBaseUrl: 'http://192.168.1.40:3000' });
    fireEvent.click(screen.getByRole('button', { name: 'Rooms' }));
    expect(await screen.findByText('Intro · 22 players · 6 teams')).toBeInTheDocument();
    expect(screen.getByText('Registration locked')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open ABC234' })).toBeInTheDocument();
  });
  it('keeps the same session across console panels and disables commands after a drop', async () => {
    credentials.setHostToken(TEST_TOKEN); localStorage.setItem('christmas-price-party:host:selected-room', 'ABC234'); respondRooms();
    render(<HostPage/>); await waitFor(() => expect(sockets.sockets).toHaveLength(1));
    act(() => { sockets.sockets[0]!.establish(); sockets.sockets[0]!.serverEmit('state', hostFixture()); });
    fireEvent.click(screen.getByRole('button', { name: 'Roster' })); fireEvent.click(screen.getByRole('button', { name: 'Settings' })); fireEvent.click(screen.getByRole('button', { name: 'Run show' }));
    expect(sockets.sockets).toHaveLength(1); act(() => sockets.sockets[0]!.drop());
    expect(screen.getByRole('status')).toHaveTextContent('Reconnecting'); expect(screen.getByRole('button', { name: 'Start the show' })).toBeDisabled();
  });
});
