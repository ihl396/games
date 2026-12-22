import { mkdirSync, accessSync, constants } from 'node:fs';
import { assertPortFree, configuration, ensureBuild, ensureDependencies, loadEnvironment, networkAdvice, run, startServer } from './deploy-lib.mjs';

const help = `Usage: scripts/start-party.sh [--check | --help]

Start the party on macOS or Linux with Node 22. No Docker is needed.
First setup installs locked npm dependencies and builds (internet required).
Later starts reuse dependencies/builds until inputs change; play works offline.
The launcher initializes SQLite, binds 0.0.0.0, and prints guest/host/TV details.

--check  Validate the address, free port, installed dependencies, current build,
         and shipped content, without installing, building, or starting a server.
         Creates DATA_DIR if necessary and checks it is writable.

Configuration: environment overrides .env in the project root.
  PORT=3000  DATA_DIR=./data  HOST_PASSWORD=<optional>  PUBLIC_URL=<optional>
HOST is always 0.0.0.0 so phones can connect. A generated password is saved in
SQLite; every start prints the effective password locally. Keep it private.
PUBLIC_URL overrides the QR base URL; use the laptop's LAN origin for home play.
Relative DATA_DIR paths are resolved from the project root.

${networkAdvice}
Use scripts/backup-party.sh before the party or while a game is running.

Container alternative (Docker Desktop on macOS):
  cp .env.example .env
  # Set PUBLIC_URL=http://<laptop-LAN-IP>:3000 in .env (required).
  docker compose up --build -d
  docker compose logs party   # First generated host password appears here.
  docker compose down        # Keeps the named data volume; never add -v to keep it.
If PORT changes, include the same external port in PUBLIC_URL.
`;

try {
  const args = process.argv.slice(2);
  if (args.length === 1 && ['--help', '-h'].includes(args[0] ?? '')) console.log(help);
  else {
    if (args.length > 1 || (args.length === 1 && args[0] !== '--check')) throw new Error(help);
    const check = args[0] === '--check';
    loadEnvironment();
    const config = configuration();
    if (!config.lanUrls.length) console.warn(`WARNING: No LAN IPv4 address found. Guest joining is unavailable.\n${networkAdvice}`);
    else console.log(`Detected LAN join address: ${config.lanUrls.join(', ')}`);
    await assertPortFree(config.port);
    ensureDependencies(check);
    run(process.execPath, ['content/validate.mjs']);
    ensureBuild(check);
    mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
    accessSync(config.dataDir, constants.R_OK | constants.W_OK | constants.X_OK);
    if (check) console.log(`PREFLIGHT PASS: port ${config.port} free; build current; content valid; data directory writable (${config.dataDir}). No server started.`);
    else {
      run('npm', ['run', 'db:init'], { env: { ...process.env, DATA_DIR: config.dataDir, PUBLIC_URL: config.publicUrl } });
      await startServer(config);
    }
  }
} catch (error) {
  console.error(`Party start refused: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
