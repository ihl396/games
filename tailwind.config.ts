import type { Config } from 'tailwindcss';
import { PALETTE } from './shared/src/constants';

export default {
  content: ['./index.html', './client/src/**/*.{ts,tsx}'],
  theme: { extend: { colors: PALETTE, fontFamily: { display: ['Bebas Neue', 'sans-serif'], body: ['Inter', 'sans-serif'] } } },
  plugins: [],
} satisfies Config;
