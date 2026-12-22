import { resolve } from 'node:path';
import { defineConfig, loadEnv, normalizePath } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const backend = `http://127.0.0.1:${process.env.PORT || env.PORT || '3000'}`;
  const privateDirs = new Set(['content', 'data', env.DATA_DIR || 'data', 'playtest-review']);
  return {
    plugins: [react()],
    build: { outDir: 'dist/client', emptyOutDir: true },
    server: {
      // Keep Vite's default exclusions. Only the game server can expose bank media and spoken lines.
      fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', ...Array.from(privateDirs, dir => `${normalizePath(resolve(dir))}/**`)] },
      proxy: {
        '/api': backend,
        '/media': backend,
        '/socket.io': { target: backend, ws: true },
      },
    },
  };
});
