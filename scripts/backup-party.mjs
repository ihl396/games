import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadEnvironment, root } from './deploy-lib.mjs';

/** @param {string} dataDir @param {string} destination */
export async function backupData(dataDir, destination) {
  const source = realpathSync(dataDir);
  // Resolve existing ancestors too, so a symlink cannot hide a destination inside DATA_DIR.
  /** @param {string} filename @returns {string} */
  function canonical(filename) {
    if (existsSync(filename)) return realpathSync(filename);
    return path.join(canonical(path.dirname(filename)), path.basename(filename));
  }
  const target = canonical(path.resolve(destination));
  const relative = path.relative(source, target);
  if (!relative || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))) {
    throw new Error('Backup destination must be outside DATA_DIR.');
  }
  if (!lstatSync(path.join(source, 'game.sqlite')).isFile()) throw new Error('DATA_DIR/game.sqlite must be a regular SQLite file.');
  const Database = (await import('better-sqlite3')).default;
  mkdirSync(target, { recursive: true, mode: 0o700 });
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const staging = mkdtempSync(path.join(target, `.incomplete-party-${timestamp}-`));
  const completed = path.join(target, path.basename(staging).replace('.incomplete-', ''));
  const cleanup = () => rmSync(staging, { recursive: true, force: true });
  const onInt = () => { cleanup(); process.exit(130); };
  const onTerm = () => { cleanup(); process.exit(143); };
  process.once('SIGINT', onInt);
  process.once('SIGTERM', onTerm);
  let db;
  try {
    db = new Database(path.join(source, 'game.sqlite'), { readonly: true, fileMustExist: true });
    // SQLite's online backup API includes committed WAL transactions without copying live sidecars.
    await db.backup(path.join(staging, 'game.sqlite'));
    db.close();
    db = undefined;
    const snapshot = new Database(path.join(staging, 'game.sqlite'));
    try {
      if (snapshot.pragma('quick_check', { simple: true }) !== 'ok') throw new Error('SQLite backup integrity check failed.');
      snapshot.pragma('journal_mode = DELETE');
    } finally { snapshot.close(); }
    // Uploads are immutable random filenames. Copy AFTER the database snapshot so every
    // upload referenced by that snapshot is present; concurrent new uploads are harmless extras.
    /** @param {string} from @param {string} to */
    const copyEntry = (from, to) => {
      const info = lstatSync(from);
      if (info.isDirectory()) {
        mkdirSync(to, { mode: 0o700 });
        for (const name of readdirSync(from)) copyEntry(path.join(from, name), path.join(to, name));
      } else if (info.isFile()) cpSync(from, to, { errorOnExist: true, force: false });
      else throw new Error(`Refusing to back up a symlink or special file: ${from}`);
    };
    for (const name of readdirSync(source)) {
      if (/^game\.sqlite(?:-(?:wal|shm|journal))?$/.test(name)) continue;
      copyEntry(path.join(source, name), path.join(staging, name));
    }
    renameSync(staging, completed);
    return completed;
  } finally {
    db?.close();
    cleanup();
    process.off('SIGINT', onInt);
    process.off('SIGTERM', onTerm);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const args = process.argv.slice(2);
    if (args.length === 1 && ['--help', '-h'].includes(args[0] ?? '')) {
      console.log(`Usage: scripts/backup-party.sh [DESTINATION_DIRECTORY]

Snapshot a running or stopped party safely, including uploaded images and saved
credentials. Uses SQLite's online backup API; never copies a live WAL database.
Node 22 and the app's installed dependencies are required. Environment overrides
.env; DATA_DIR defaults to ./data, relative to the project root.
DESTINATION_DIRECTORY defaults to <DATA_DIR>-backups; it must be outside DATA_DIR.
Relative destination paths are also resolved from the project root.
Each completed snapshot has a UTC timestamp and unique suffix. Partial snapshots
are removed on errors, Ctrl-C and SIGTERM. Keep snapshots private like the data.

  scripts/backup-party.sh
  DATA_DIR=/path/to/data scripts/backup-party.sh /path/to/backups

Restore: stop the server, preserve the old data directory, then copy a completed
snapshot directory in its place (including game.sqlite and uploads). Never merge
it into a running data directory or keep old game.sqlite-wal/-shm files.

Container backup (use a path outside DATA_DIR and copy to the laptop afterward):
  docker compose exec party node scripts/backup-party.mjs /tmp/party-backups
  docker compose cp party:/tmp/party-backups ./party-backups
Copy it out before removing or recreating the container.
`);
    } else {
      if (args.length > 1 || args[0]?.startsWith('-')) throw new Error('Usage: scripts/backup-party.sh [DESTINATION_DIRECTORY]');
      loadEnvironment();
      const dataDir = path.resolve(root, process.env.DATA_DIR || './data');
      const destination = args[0] ? path.resolve(args[0]) : `${dataDir}-backups`;
      const completed = await backupData(dataDir, destination);
      console.log(`BACKUP COMPLETE: ${completed}`);
    }
  } catch (error) {
    console.error(`Backup failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
