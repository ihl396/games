import path from 'node:path';
import { z } from 'zod';
import packageJson from '../../package.json';

export interface AppConfig {
  port: number; host: string; publicUrl: string | null; hostPassword: string | null;
  dataDir: string; contentDir: string; clientDistDir: string; version: string;
  announcerPython?: string;
}
const envSchema = z.object({
  PORT: z.coerce.number().int().min(0).max(65535).default(3000), HOST: z.string().min(1).default('0.0.0.0'),
  PUBLIC_URL: z.string().url().refine(value => /^https?:\/\//.test(value)).optional(),
  HOST_PASSWORD: z.string().min(1).optional(), DATA_DIR: z.string().min(1).default('./data'),
  ANNOUNCER_PYTHON: z.string().optional(),
});
export function readConfig(env: NodeJS.ProcessEnv = process.env, baseDir = process.cwd()): AppConfig {
  const parsed = envSchema.parse(Object.fromEntries(Object.entries(env).filter(([, value]) => value !== '')));
  return {
    port: parsed.PORT, host: parsed.HOST, publicUrl: parsed.PUBLIC_URL ?? null, hostPassword: parsed.HOST_PASSWORD ?? null,
    dataDir: path.resolve(baseDir, parsed.DATA_DIR), contentDir: path.resolve(baseDir, 'content'),
    clientDistDir: path.resolve(baseDir, 'dist/client'), version: packageJson.version,
    ...(parsed.ANNOUNCER_PYTHON && path.isAbsolute(parsed.ANNOUNCER_PYTHON) && { announcerPython: parsed.ANNOUNCER_PYTHON }),
  };
}
