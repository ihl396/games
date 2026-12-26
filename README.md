# The Price Is Right: Christmas Edition

Guess the retail price without going over. Guests send suggestions from their phones, captains lock in a bid, and the host reveals the price on the TV. The game is designed for 22 guests in six teams, with prizes for the top three.

[Quick start](#quick-start) · [Set up with Codex](#set-up-with-codex) · [Host manual](docs/host-manual.md)

## Screenshots

In this demo game, four teams have locked in. With 25 seconds left, the Sleighers’ captain can still review three teammates’ guesses.

<p align="center">
  <a href="docs/screenshots/tv-bidding.png"><img src="docs/screenshots/tv-bidding.png" width="77%" alt="TV showing the product, countdown and bid status for all six teams"></a>
  <a href="docs/screenshots/phone-bid.png"><img src="docs/screenshots/phone-bid.png" width="20%" alt="Captain’s phone showing three private suggestions and a bid ready for review"></a>
</p>

<details>
<summary><strong>Price reveal and standings</strong></summary>

Once the captains lock in their bids, the host reveals the price and awards points.

<p align="center">
  <a href="docs/screenshots/tv-price.png"><img src="docs/screenshots/tv-price.png" width="77%" alt="TV revealing the retail price alongside all six bids"></a>
  <a href="docs/screenshots/phone-locked.png"><img src="docs/screenshots/phone-locked.png" width="20%" alt="Phone confirming the team’s locked bid"></a>
</p>
<p align="center">
  <a href="docs/screenshots/tv-results.png"><img src="docs/screenshots/tv-results.png" width="77%" alt="TV showing how many points each team earned for its bid"></a>
  <a href="docs/screenshots/phone-standings.png"><img src="docs/screenshots/phone-standings.png" width="20%" alt="Phone leaderboard showing team rankings and scores"></a>
</p>

</details>

<details>
<summary><strong>Host console, questions and sound</strong></summary>

The host can shuffle the lineup before the show, then watch bids arrive and extend the timer.

<p align="center">
  <a href="docs/screenshots/questions.png"><img src="docs/screenshots/questions.png" width="49%" alt="Question editor with round filters, product search and shuffle controls"></a>
  <a href="docs/screenshots/host.png"><img src="docs/screenshots/host.png" width="49%" alt="Private host console with live bids, product notes, timer and standings"></a>
</p>

Turn the music down while keeping the announcer at full volume.

![TV sound controls with music at 25%, voice at 100% and effects at 60%](docs/screenshots/sound.png)

</details>

## Quick start

On a laptop with Node 22 installed, run these commands from the repository root.

```sh
node --version
npm ci --no-audit --no-fund
bash scripts/start-party.sh
```

The first line must report v22.x. First setup needs internet for dependencies; a prepared laptop can run the party without internet. Keep the terminal open. Read the [host manual](docs/host-manual.md) before inviting guests.

## Set up with Codex

Open this checkout in Codex and ask `$setup-price-party` to start the game. The [project skill](.agents/skills/setup-price-party/SKILL.md) checks Node 22, launches the game and verifies the host page. Each installation generates its own password. The standard game and recorded announcer clips need no API keys.

## Setup and party night

Use macOS or Linux, Node 22 (the package requires >=22 and <23), npm, and a browser. Check the tools:

```sh
node --version
npm --version
```

Install dependencies with the locked versions:

```sh
npm ci --no-audit --no-fund
```

If the native SQLite dependency cannot install, use Node 22 and install your platform's C/C++ build tools and Python 3, then repeat installation. Do the first installation while online.

You can initialise the database separately; this creates the schema, not a room or host password:

```sh
npm run db:init
```

For the party, the one command is:

```sh
bash scripts/start-party.sh
```

The launcher checks Node and the port, installs missing/stale dependencies, validates shipped content, builds when needed, initialises SQLite, then starts the server on all network interfaces. It prints detected LAN addresses and a banner with **HOST CONSOLE**, **TV DISPLAY**, **GUEST JOIN ADDRESS**, **QR/public base URL** when available, **HOST PASSWORD**, and **DATA DIRECTORY**. The password is private: do not put the terminal on the TV. It is printed on every launcher start, including when an existing generated password is reused.

Open the printed host address (normally http://localhost:3000/host), sign in, and choose **New room**. Use **TV ↗** to open that room's display. Choose **Enable sound** on the TV. Adjust Music, Voice and Effects in [Settings → TV sound](docs/host-manual.md#tv-sound) and choose **Save**. Guests use the printed LAN address or the TV QR; localhost only refers to the device opening it. Allow Node through the firewall and keep all devices on the same non-isolated Wi-Fi. Stop with Ctrl-C.

Before leaving setup, stop the server and run the non-starting preflight:

```sh
bash scripts/start-party.sh --check
```

Success ends with **PREFLIGHT PASS**. It requires a free port and a build prepared by the launcher; it can create the data directory. It cannot test whether your router lets phones reach the laptop. Test a real phone too. If stale, run the launcher once more. Do not update software immediately before the party.

Open **Questions** in the lobby to search 100 products, including cars, golf gear and clothing. The 50 questions include 17 in play, 28 backups and five tiebreakers. **Shuffle all** changes the order. **New lineup** mixes in backups. [Review the question controls](docs/host-manual.md#pick-questions).

## Configuration and saved data

Optional configuration goes in a local .env file, using [.env.example](.env.example) as the template, or in the launching shell. Shell values take precedence. Empty values are treated as unset. Restart the server after changing configuration. No configuration file is required for local play.

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | 3000 | HTTP and Socket.IO port. The launcher accepts 1–65535; direct server configuration also accepts 0 for an ephemeral test port. |
| `HOST` | 0.0.0.0 | Direct server bind address. The party launcher and Compose always force 0.0.0.0 for guest access. |
| `PUBLIC_URL` | unset | Guest-facing HTTP(S) origin, including any non-default port. A room's **Public base address** takes priority, then this value, then detected LAN IPv4. The launcher rejects paths, credentials, queries and fragments. |
| `HOST_PASSWORD` | unset | Use this password when set. Otherwise reuse or generate one saved in SQLite. The CLI simulator also reads it with its demo option. |
| `DATA_DIR` | ./data | SQLite and uploaded images. Relative paths resolve from the repository root when using the launcher; direct npm commands resolve from the current directory. |

The server substitutes a detected LAN address for a loopback public URL when one is available. With multiple interfaces, select the reachable address in **Settings → Detected LAN addresses → Apply**. Changing the origin also changes the browser's storage namespace: guests may need rejoin links on the new address.

The default data directory contains game.sqlite (rooms, bids, receipts, score ledger, audit records, bank override, host sessions and generated password), SQLite's live WAL/SHM sidecars, and uploads. The generated password is stored in readable form in the database; session tokens are stored there as hashes. Protect the data directory and backups. An explicit password override does not revoke existing host tokens. The shipped bank and images live in `content/bank.json` and `content/images/`. A new room copies its lineup; later bank changes do not alter that copy.

The deployment proof tooling also reads the following environment inputs. They are not party settings and should not be added to your .env file:

| Variable | Default | Use |
| --- | --- | --- |
| `TMPDIR` | /tmp | Temporary directory base for `scripts/test-deploy.sh`. |
| `PARTY_TEST_TMP` | required by its test runner | Temporary root supplied by that script to `scripts/deploy.test.ts`. |
| `BASE_URL` | supplied by the proof script | Container's temporary HTTP address for its embedded probes. |
| `PROOF_FILE` | supplied by the proof script | Temporary restart-proof credentials file for those probes. |

## Development and checks

From the repository root:

```sh
npm run dev
```

This runs the API and Vite as two development processes. Open the Vite address printed in the terminal (normally http://localhost:5173/host). Vite proxies API, media and sockets to the backend on the configured port. For phones joining the development client, set the room's **Public base address** to the laptop's LAN origin with the Vite port. The normal party launcher serves the built client on one port.

To build and run that production server directly:

```sh
npm run build
npm start
```

The direct start prints its listening address and prints a generated password only when first created. Use the launcher for the full address/password banner.

The one command that proves the build is:

```sh
npm run check
```

It runs TypeScript checks, lint, offline content validation, the production build, unit/integration tests and deployment-script tests. Browser acceptance is a separate command below. To run just the build and unit/integration/deployment-script tests:

```sh
npm run test
```

Browser prerequisite and end-to-end command:

```sh
npx playwright install chromium webkit
npm run test:e2e
```

For a focused review, run these from the repository root with Playwright Chromium installed.

| Command | Result |
| --- | --- |
| `npm run test:snapshots` | Compare 24 host, phone, join and TV screens against the PNGs in `e2e/snapshots/`. |
| `npm run judge:ui` | Write a local ranking to `playtest-review/ui/index.html` and scores to `playtest-review/ui/scores.json`. Open the HTML locally, select a screen, then choose **Compare** where an earlier capture exists. |
| `npm run test:snapshots -- --update-snapshots` | Replace the baseline after inspecting the differences and accepting the new design. |

The local judge uses browser measurements. Each screen starts at 100. Layout faults can cost 40 points, small text 20, targets below 44 px or unnamed controls 15, a primary task outside the viewport 15 and long copy 10. Word counts include rosters and other game data, so review the flagged screens before trimming. Layout faults, missing control names and hidden main tasks fail the judge. See [the rubric](e2e/ui-judge.ts) and [the scenes](e2e/ui.spec.ts). Compare snapshots using the same Chromium build and OS as the baselines (macOS) to avoid font rendering differences.

On Linux, install browser system libraries too with `npx playwright install --with-deps chromium webkit` (requires permission to install OS packages). The suite in `e2e/` runs a full host/phone/TV party in Chromium and WebKit, plus screen-layout checks in Chromium and mobile player/join layout checks in WebKit. Its setup builds missing or stale production output and starts its own servers with temporary data; no manually started party server is needed.

Allow several minutes for browser acceptance, plus browser installation and any needed build. `playwright.config.ts` sets two workers, no retries and a 180-second limit per test; this is not a total-suite time limit. The reporter prints each test's seconds and the actual total runtime at completion, so use that measurement for your machine.

Validate the shipped content offline:

```sh
npm run validate:content
```

The documentation proving check is:

```sh
npm ci --no-audit --no-fund && node docs/check-docs.mjs
```

It checks documented npm script names, repository paths in inline code, relative document links (including headings), and environment-variable coverage against configuration and scripts. It does not run the game tests or certify prices. See [architecture](docs/architecture.md) for test ownership and extension points.

## Rehearsal

In a separate rehearsal room, use **Roster → Add simulated players**, leaving **Simulated player count** at 22. They form teams, suggest and bid; you still drive every show control. Follow the [complete rehearsal](docs/host-manual.md#before-the-party) through the finale. **Remove simulated players** removes their roster entries. Use a fresh room for guests.

To add command-line players to an existing room with registration open, leave the party server running and use a second Bash terminal:

```sh
read -r -p 'Room code: ' party_room
npm run simulate -- --url http://localhost:3000 --room "$party_room" --players 22 --seed 1
```

To create and drive a whole demonstration automatically against that server:

```sh
read -r -s -p 'Host password: ' party_password
HOST_PASSWORD="$party_password" npm run simulate -- --url http://localhost:3000 --demo --players 22 --seed 1 --seconds 5
unset party_password
```

The demo prints its room code, progress and final standings. Open that room's TV page to watch. Its short timers and automatic pacing demonstrate the protocol; practise live hosting with the console too. CLI players need their terminal kept open; Ctrl-C disconnects them but leaves roster entries. Server-managed players stop when the server stops and do not resume after restart; remove them and add fresh ones in an open lobby. Additional CLI options:

```sh
npm run simulate -- --help
```

## Backup and restore

While running or stopped:

```sh
bash scripts/backup-party.sh
```

It prints **BACKUP COMPLETE:** followed by a timestamped snapshot directory, by default inside the data directory's sibling with the suffix -backups. It uses SQLite's online backup API and copies uploads and other data files; it does not copy a live database file blindly. Choose a separate destination interactively if needed:

```sh
read -r -p 'Backup destination directory: ' party_backup
bash scripts/backup-party.sh "$party_backup"
```

To restore, stop the server, preserve the entire old data directory separately, and replace it with the entire completed snapshot directory. Do not merge databases, retain old WAL/SHM files, or restore into a running server. Start using the restored directory as the data directory. Keep the corresponding application/content version too: backups do not include the source tree, shipped media, or local .env file. Results exported from **Recovery** are useful records, not restorable database backups.

## Container

Docker Engine with Compose (Docker Desktop on macOS) is optional. Check availability:

```sh
docker --version
docker compose version
docker info
```

For Compose, first create a local .env file from [.env.example](.env.example). Set its public URL to the laptop's actual LAN origin and external port; Compose deliberately refuses an empty public URL because a container cannot discover the laptop's Wi-Fi address. Then:

```sh
docker compose up --build -d
docker compose logs party
```

The service publishes port 3000 by default and persists data in the project's named party-data volume. The initial generated password is in the logs; subsequent container starts do not reprint it. The image runs as the node user, serves locally bundled media, and has an HTTP health check. Compose restarts it unless stopped. Stop without deleting data:

```sh
docker compose down
```

Do not add the volume-deletion option. Back up and copy the backup to the laptop before removing/recreating the container:

```sh
docker compose exec party node scripts/backup-party.mjs /tmp/party-backups
docker compose cp party:/tmp/party-backups ./party-backups
```

The temporary container backup directory is not persistent storage. Container operation is documented from `Dockerfile`, `docker-compose.yml` and the deployment scripts; see [decisions and limits](docs/decisions.md) before choosing a hosting environment.

## Optional public hosting

Use the same container on one server with a persistent volume and a reachable HTTPS origin. Configure DNS and TLS on that host, forward HTTP and WebSocket traffic to the app's single port, and set the public URL to the HTTPS origin (no path prefix). Set a private host password and restrict access to your party. No cloud provisioning, proxy configuration or certificate automation is included.

After creating the hosting server's .env file, setting its public URL/password and connecting persistent storage, the application commands are the same:

```sh
docker compose up --build -d
docker compose logs party
```

Do not run multiple replicas against the database. Proxy headers are not trusted: login/join limits see the proxy IP, so failed logins can lock out other guests behind it. There is no automatic host-session expiry or logout/revocation screen. Rehearse the actual hosted address with phones; this is an optional operator-managed path, not a deployed service or a substitute for Wi-Fi preparation.

## Further reading

- [Host manual](docs/host-manual.md): controls, rules and party-night recovery.
- [Content guide](docs/content.md): room edits, bank import/export, price research and images.
- [Shipped bank research](content/README.md): pricing provenance and image exceptions.
- [Architecture](docs/architecture.md): state, secrecy, persistence and module ownership.
- [Decisions and limitations](docs/decisions.md): departures and rough edges.
- [Independent requirements audit](audit/requirements-audit.md): source/test inspection against the owner's original brief, with evidence, gaps and unverified claims; it records its audited base and is not a fresh test run of this merged tree.
