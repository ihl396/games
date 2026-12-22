import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { AppRoutes } from './router';

describe('lazy routes without a server', () => {
  it.each([
    ['/', 'Come on down!'], ['/play/ABC234', 'You’re almost in'],
    ['/display/ABC234', 'Getting the show ready…'], ['/host', 'Host sign-in'],
  ])('lazy-loads and renders the real page at %s while unconnected', async (route, heading) => {
    render(<MemoryRouter initialEntries={[route]}><AppRoutes /></MemoryRouter>);
    expect(await screen.findByRole('heading', { name: heading })).toBeInTheDocument();
  });
});
