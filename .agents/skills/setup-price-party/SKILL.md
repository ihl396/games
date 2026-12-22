---
name: setup-price-party
description: Set up, launch, or troubleshoot the Christmas Price Party game from this checkout on macOS or Linux. Use for a fresh clone, a local rehearsal, or getting the host, TV and guest devices ready for game night.
---

# Set up Christmas Price Party

Work from the repository root containing `scripts/start-party.sh` and `package-lock.json`. Use the existing checkout and keep existing rooms and local configuration intact.

1. Check `node --version` and `npm --version`. Use Node 22 as pinned in `.nvmrc`. If nvm is available, run `nvm use` or `nvm install 22` as needed. The native SQLite module is tied to the Node version.
2. Respect settings from the shell and local `.env` without displaying its contents. Defaults are port 3000 and `./data`. Leave `HOST_PASSWORD` unset for automatic password generation and reuse. Stock play needs no external accounts, API keys, Docker, or Python voice model.
3. Check the chosen port. If an existing game is healthy, reuse it. Avoid stopping a live game. Use a separate free port **and** separate `DATA_DIR` for an independent rehearsal. Never run two game servers against one database.
4. Start the launcher on a trusted network. It binds to all interfaces so phones can join. First launch installs locked dependencies, validates the bank, builds the app, and initializes SQLite. Keep it running in a persistent terminal.

```bash
umask 077
bash scripts/start-party.sh
```

The launcher prints the host password. Use the command above in the owner’s private terminal. In an agent tool, suppress credentials before they enter tool output. For example, run this instead in a persistent Bash session. It only passes known startup status lines.

```bash
umask 077
set -o pipefail
bash scripts/start-party.sh 2>&1 | awk '/^(Christmas Price Party listening on |content: OK|HOST CONSOLE$|Party start refused: Port [0-9]+ is already in use)/ { print; fflush() }'
```

If the launch fails, check the Node version, port, network, data directory permissions, and `npm run validate:content`. For a native dependency failure on Node 22, check build tools and Python 3, then retry `npm ci --include=dev --no-audit --no-fund`. Do not paste credentials, tokens, full server logs or database contents into chat.

## Verify and hand off

Use the actual bound port. Check that the health response has `ok: true` and the host page loads. Open the page in a browser if available.

```bash
curl -fsS "http://127.0.0.1:${PORT:-3000}/api/health"
curl -fsS -o /dev/null "http://127.0.0.1:${PORT:-3000}/host"
```

Give the owner the host URL. The password is in the private launcher terminal. For an agent-managed launch using automatic credentials, the owner can display it privately from the repository root with the following command. It reads the configured database without modifying it. Leave this step to the owner unless they ask for the password. If a password override is set, use that instead.

```bash
node --input-type=module -e "import 'dotenv/config'; import Database from 'better-sqlite3'; import path from 'node:path'; const db = new Database(path.join(process.env.DATA_DIR || 'data', 'game.sqlite'), {readonly:true, fileMustExist:true}); console.log(process.env.HOST_PASSWORD || db.prepare('SELECT value FROM config WHERE key = ?').pluck().get('hostPassword')); db.close()"
```

Choose **New room → TV → Enable sound**. Have a phone on the same Wi-Fi scan the TV QR. If the detected address is wrong, use **Settings → Guest link → Apply** and retest. Review [the host manual](../../../docs/host-manual.md) for rehearsal steps. The optional offline voice model is described in [the architecture guide](../../../docs/architecture.md#tv-announcer).

For a later preflight, use `bash scripts/start-party.sh --check` with the server stopped. This requires the free port and the launcher's existing build stamp. Keep private configuration, recordings and backups outside Git.
