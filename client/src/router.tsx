import { lazy, Suspense } from 'react';
import { Route, Routes } from 'react-router-dom';
import { PAGE_ROUTES } from '../../shared/src/rest';

const JoinPage = lazy(() => import('./join/index'));
const PlayerPage = lazy(() => import('./player/index'));
const DisplayPage = lazy(() => import('./display/index'));
const HostPage = lazy(() => import('./host/index'));
export function AppRoutes() {
  return <Suspense fallback={<p role="status">Loading…</p>}><Routes>
    <Route path={PAGE_ROUTES.join} element={<JoinPage />} />
    <Route path={PAGE_ROUTES.player} element={<PlayerPage />} />
    <Route path={PAGE_ROUTES.display} element={<DisplayPage />} />
    <Route path={PAGE_ROUTES.host} element={<HostPage />} />
    <Route path="*" element={<main><h1>Page not found</h1><a href="/">Join the party</a></main>} />
  </Routes></Suspense>;
}
