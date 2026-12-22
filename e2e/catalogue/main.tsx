import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import '@fontsource/bebas-neue/latin-400.css';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-600.css';
import '../../client/src/styles.css';
import { DisplayScreen } from '../../client/src/display/screen';
import { displayStateCatalogue } from '../../client/src/display/catalogue';
import { HostScreen } from '../../client/src/host/screen';
import { hostStateCatalogue } from '../../client/src/host/catalogue';
import { PlayerScreen } from '../../client/src/player/screen';
import { playerStateCatalogue } from '../../client/src/player/catalogue';
import { JoinScreen } from '../../client/src/join';
import { joinStateCatalogue } from '../../client/src/join/catalogue';
import type { Surface } from '../layout-types';

const root = createRoot(document.getElementById('root')!);
const catalogues = { display: displayStateCatalogue, host: hostStateCatalogue, player: playerStateCatalogue, join: joinStateCatalogue };
window.catalogueHarness = {
  names: (surface: Surface) => catalogues[surface].map(entry => entry.name),
  async render(surface: Surface, name: string) {
    const key = `${surface}:${name}`;
    flushSync(() => {
      switch (surface) {
        case 'display': { const entry = displayStateCatalogue.find(entry => entry.name === name); if (!entry) throw new Error(key); root.render(<DisplayScreen key={key} {...entry.props}/>); break; }
        case 'host': { const entry = hostStateCatalogue.find(entry => entry.name === name); if (!entry) throw new Error(key); root.render(<HostScreen key={key} {...entry.props}/>); break; }
        case 'player': { const entry = playerStateCatalogue.find(entry => entry.name === name); if (!entry) throw new Error(key); root.render(<PlayerScreen key={key} {...entry.props}/>); break; }
        case 'join': { const entry = joinStateCatalogue.find(entry => entry.name === name); if (!entry) throw new Error(key); root.render(<JoinScreen key={key} {...entry.props}/>); break; }
      }
    });
    window.scrollTo(0, 0);
    await document.fonts.ready;
    await Promise.all([...document.images].map(image => image.decode().catch(() => undefined)));
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  },
};
