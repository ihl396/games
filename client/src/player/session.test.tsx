import { StrictMode } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { createCredentialStore, createRestClient, type SessionHookOptions } from '../core';
import { fakeFetch, socketHarness, TEST_TOKEN } from '../core/testing/fakes';
import PlayerPage from './index';
import { catalogueQuestion, catalogueView } from './catalogue';

function LocationProbe() { const location = useLocation(); return <output data-testid="address">{location.pathname}{location.search}{location.hash}</output>; }
function setup(saved = false) {
  const store = createCredentialStore({ storage: null, createId: () => 'device-with-128-bit-test-id' });
  if (saved) store.setPlayer('ABC234', { playerId: 'jordan', playerToken: TEST_TOKEN });
  const sockets = socketHarness();
  const http = fakeFetch();
  const rest = createRestClient({ fetch: http.fetcher, credentials: store });
  const options: SessionHookOptions = { credentials: store, rest, socketFactory: sockets.factory, now: () => 1_800_000_000_000, retryBaseMs: 0, random: () => 0 };
  const mount = (url = '/play/ABC234', strict = false) => {
    const page = <MemoryRouter initialEntries={[url]}><Routes><Route path="/play/:roomCode" element={<PlayerPage sessionOptions={options}/>}/></Routes><LocationProbe/></MemoryRouter>;
    return render(strict ? <StrictMode>{page}</StrictMode> : page);
  };
  return { store, sockets, http, mount };
}

describe('player route / real core session', () => {
  it('asks a fresh device only for its name, then uses the core join credentials', async () => {
    const { http, store, sockets, mount } = setup();
    http.respond({ playerId: 'jordan', playerToken: TEST_TOKEN }); mount('/play/abc234');
    expect(screen.getByLabelText('Display name')).toBeVisible();
    fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'Jordan' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Let’s play' })));
    expect(http.requests).toHaveLength(1);
    expect(http.requests[0]?.url).toBe('/api/rooms/ABC234/players');
    expect(JSON.parse(String(http.requests[0]?.init.body))).toEqual({ name: 'Jordan', deviceId: 'device-with-128-bit-test-id' });
    expect(store.getPlayer('ABC234')?.playerToken).toBe(TEST_TOKEN);
    const socket = sockets.sockets.at(-1)!;
    act(() => { socket.establish(); socket.serverEmit('state', catalogueView()); });
    expect(screen.queryByLabelText('Display name')).not.toBeInTheDocument();
    expect(screen.getByText('You’re on the list!')).toBeVisible();
  });
  it('resumes a stored session without a form, including refresh during results', () => {
    const { http, sockets, mount } = setup(true);
    const first = mount();
    expect(screen.queryByLabelText('Display name')).not.toBeInTheDocument();
    const view = catalogueView({ phase: 'question', activeQuestion: catalogueQuestion('single', 'results') });
    act(() => { sockets.sockets.at(-1)!.establish(); sockets.sockets.at(-1)!.serverEmit('state', view); });
    expect(screen.getByText('How did you do?')).toBeVisible();
    first.unmount(); mount();
    act(() => { sockets.sockets.at(-1)!.establish(); sockets.sockets.at(-1)!.serverEmit('state', view); });
    expect(screen.getByText('How did you do?')).toBeVisible();
    expect(http.requests).toHaveLength(0);
  });
  it('consumes a rejoin link once in StrictMode and replaces only its token in the URL', async () => {
    const { http, store, mount } = setup();
    const token = 'new-player-credential-at-least-22-characters';
    http.respond({ playerId: 'jordan', playerToken: token });
    mount(`/play/ABC234?rejoinToken=${TEST_TOKEN}&keep=1#party`, true);
    await waitFor(() => expect(screen.getByTestId('address')).toHaveTextContent('/play/ABC234?keep=1#party'));
    expect(http.requests).toHaveLength(1);
    expect(http.requests[0]?.url).toBe('/api/rooms/ABC234/rejoin');
    expect(JSON.parse(String(http.requests[0]?.init.body))).toEqual({ rejoinToken: TEST_TOKEN });
    expect(store.getPlayer('ABC234')?.playerToken).toBe(token);
    expect(screen.queryByLabelText('Display name')).not.toBeInTheDocument();
  });
  it('leaves expired rejoin links on an explained name form without retry loops', async () => {
    const { http, store, mount } = setup(true);
    http.respond({ error: { code: 'UNAUTHORIZED', message: 'Rejoin link expired or already used.' } }, 401);
    mount(`/play/ABC234?rejoinToken=${TEST_TOKEN}`, true);
    await waitFor(() => expect(screen.getByLabelText('Display name')).toBeVisible());
    expect(screen.getByRole('alert')).toHaveTextContent('Rejoin link expired or already used.');
    expect(screen.getByTestId('address')).toHaveTextContent('/play/ABC234');
    expect(screen.getByTestId('address')).not.toHaveTextContent('rejoinToken');
    expect(http.requests).toHaveLength(1);
    expect(store.getPlayer('ABC234')).toBeNull();
  });
  it('clears a refused credential and preserves its explanation without auto-joining', () => {
    const { http, store, sockets, mount } = setup(true); mount();
    act(() => sockets.sockets.at(-1)!.serverEmit('connect_error', Object.assign(new Error('refused'), { data: { code: 'UNAUTHORIZED', message: 'Invalid player credential.' } })));
    expect(screen.getByLabelText('Display name')).toBeVisible();
    expect(screen.getByRole('alert')).toHaveTextContent('Invalid player credential.');
    expect(screen.getByRole('alert')).toHaveTextContent('You may have been removed');
    expect(store.getPlayer('ABC234')).toBeNull();
    expect(http.requests).toHaveLength(0);
  });
  it('keeps the last screen when a locked phone wakes and takes a fresh snapshot', () => {
    const { sockets, mount } = setup(true); mount();
    const view = catalogueView({ phase: 'question', activeQuestion: catalogueQuestion('single', 'bidding') });
    act(() => { sockets.sockets[0]!.establish(); sockets.sockets[0]!.serverEmit('state', view); });
    act(() => window.dispatchEvent(new Event('pageshow')));
    expect(screen.getByText(/Reconnecting… Your place is saved/)).toBeVisible();
    expect(screen.getByText('Snow Day Stoneware Mug')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Review & lock' })).toBeDisabled();
    act(() => { sockets.sockets.at(-1)!.establish(); sockets.sockets.at(-1)!.serverEmit('state', { ...view, activeQuestion: catalogueQuestion('single', 'closed') }); });
    expect(screen.getByText('You were not in time')).toBeVisible();
    expect(screen.queryByText(/Reconnecting/)).not.toBeInTheDocument();
  });
  it('retries a pending command through the core and displays a late refusal', async () => {
    const { sockets, mount } = setup(true); mount();
    const view = catalogueView({ phase: 'question', activeQuestion: catalogueQuestion('single', 'bidding') });
    const first = sockets.sockets[0]!;
    act(() => { first.establish(); first.serverEmit('state', view); });
    fireEvent.change(screen.getByLabelText('Official bid ($)'), { target: { value: '24.99' } });
    fireEvent.click(screen.getByRole('button', { name: 'Review & lock' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, lock in' }));
    const original = first.commands[0]?.args[0];
    act(() => first.drop());
    expect(screen.getByText(/Your action is waiting for the connection/)).toBeVisible();
    await waitFor(() => expect(sockets.sockets).toHaveLength(2));
    const second = sockets.sockets[1]!;
    act(() => { second.establish(); second.serverEmit('state', { ...view, activeQuestion: catalogueQuestion('single', 'closed') }); });
    expect(second.commands[0]?.args[0]).toEqual(original);
    await act(async () => second.acknowledge(0, { ok: false, error: { code: 'BIDDING_CLOSED', message: 'The bidding deadline has passed.' } }));
    expect(screen.getByRole('alert')).toHaveTextContent('The bidding deadline has passed.');
  });
});
