# Architecture

## Process and state boundary

Production has one Node 22 process and one HTTP port. Express serves the built React/Vite client, REST and local media; Socket.IO attaches to the same HTTP server. `server/src/compose.ts` wires concrete modules and supports dependency overrides for tests. SQLite is local. There is no external service needed during play. Development uses separate Vite and API processes, with Vite proxying API, media and socket requests.

The client has four lazy-loaded routes: `/` for room-code entry, `/play/:roomCode` for joining and playing, `/display/:roomCode` for the TV, and `/host` for login and the console. The room code is a public locator, never a host credential.

`RoomState` in `server/src/domain/room-state.ts` is the authoritative serialisable aggregate: settings, roster, resolved lineup, round/question cursor, attempts, timer, history, score ledger, tiebreaks, audit and command receipts. Socket IDs, presence sets, timeout handles and raw session credentials are outside it. Money is integer cents throughout the domain and wire protocol; formatting/parsing belongs at the UI edge.

The engine clones its input and returns a transition result: success with state/changed/notices/data, or a typed refusal. Time, IDs and connection presence arrive through `EngineContext`. Engine, scoring, awards and views do not perform I/O or consult clocks/randomness themselves. The runtime supplies those inputs and owns persistence/publication. A score is the sum of non-void ledger entries; invalidation marks entries void rather than deleting history. Score changes increment a revision and clear tiebreak ordering.

```mermaid
flowchart LR
  Screen[Role screen] --> Session[Client session]
  Session --> Gateway[Socket gateway]
  Gateway --> Rooms[Room manager]
  Rooms --> Engine[Pure engine]
  Engine --> Next[Next RoomState]
  Next --> Store[SQLite transaction]
  Store --> Install[Install state in memory]
  Install --> Views[Role projections]
  Views --> Screen
```

## Commands, acknowledgements and receipts

`shared/src/commands.ts`, `shared/src/protocol.ts` and `shared/src/rest.ts` define the wire contracts. Socket handshakes identify host, player or read-only display. REST host actions use bearer tokens. The gateway validates the role and Zod command shape; the engine decides game legality. `getLegalHostCommandTypes` is the sole phase/stage legality implementation, projected as `HostView.legalCommands`. The host UI uses it, while payload-specific rules (capacity, an available tiebreaker, a suitable team) can still refuse an offered action.

Host/player commands carry a stable client-generated commandId. The acknowledgement is either `{ ok: true, data? }` or `{ ok: false, error: { code, message } }`. An acknowledgement confirms a command outcome; it is not a replacement view. The runtime processes each read → engine → synchronous save → install → publish sequence without awaiting midway. A failed save leaves the previous in-memory state authoritative and prevents publishing the proposed change.

Changed commands record an actor-scoped ID and canonical payload fingerprint in the saved room. A repeat with the same payload succeeds without applying again; reusing that ID for a different payload returns CONFLICT. Receipts survive reconnect/restart and are not evicted, up to a 32,768 cap per room. Fresh semantic no-ops do not write receipts because the contract has no separate no-change persistence path. Identical locked bids also have semantic duplicate protection. Rejoin credentials are deterministically regenerated from a private stored secret and receipt context so retries can return the same one-time link without saving its raw value in RoomState.

Clients receive a complete role view with monotonic version and serverNow on connect and mutation. They replace their snapshot, accepting equal versions for runtime-only presence changes and ignoring older versions. Audience-filtered notices drive optional effects such as display reload; missing a notice must not corrupt state. The socket gateway limits each socket independently (burst 40, refill 20 commands/second). HTTP separately limits login, join and rejoin; the host login limit counts failed requests.

## Secrecy is a projection boundary

`server/src/views/index.ts` and `server/src/views/copy.ts` construct explicit allowlisted objects. They never broadcast RoomState or spread a private product into a public object. Discriminated public question views omit fields before the appropriate stage. The host sees prices, source/model metadata, full lineup, audit and presence, but never team suggestions or raw credentials. A display authenticates with the room code only and cannot mutate. A player authenticates with a per-player token and sees public data plus their own team's locked answer, suggestions and captain-claim eligibility.

| Information | First public visibility |
| --- | --- |
| Upcoming product | Presenting; preview has a teaser only. Showcase presentation exposes only the items reached so far. |
| Which teams locked | Bidding. |
| Bid values | Bids revealed; a player's own team sees its official bid immediately. |
| All-over flag | Bids revealed (host sees it once closed). |
| Cart/showcase prices | Only each revealed item, then the total at its explicit reveal step. |
| Actual total / higher-lower answer | Total revealed. |
| Per-question points | Results. |

Secrecy coverage in `server/src/views/secrecy.test.ts` recursively checks strict public shapes, forbidden keys, distinctive secret values and poisoned extra fields across stages. `server/src/integration/secrecy.ts` supports live-payload checks; `server/src/built-server.test.ts` covers built-server boundaries; `server/src/testing/client-boundary.test.ts` exercises lint restrictions against importing server/content/test-bank data into client code. The HTTP app exposes only the client build and validated media, not the repository bank. Product filenames and public copy must also avoid answers; the content validator checks shipped identifiers and image filenames for price encodings. These controls protect the app's answers, not independent internet research by guests.

## Timer and persistence

The timer is idle, running with an absolute server deadline, paused with remainingMs, or expired. Clients synchronise clocks and draw deadline minus corrected local time. They do not close bidding. The room manager arms a timeout for deadline plus bidGraceMs (500ms default); the engine verifies question, attempt and deadline so stale timeout callbacks cannot close a newer attempt. Expiry is the only automatic game-stage transition. Pause stores remaining time, resume creates a new deadline, and extend adds to the current deadline or paused remainder.

`server/src/persistence/schema.ts` configures SQLite WAL, FULL synchronous writes, foreign keys and macOS full-sync options. Each save atomically stores the complete room JSON plus queryable bids, score events and audit rows. The engine alone stamps updatedAt and lastSavedAt on changed transitions. The same database stores the imported-bank override, host-session hashes and private configuration. Uploaded media are separate immutable files in the data directory.

Boot restores non-ended rooms. A running countdown becomes paused with max(0, deadlineAt − lastSavedAt); this is time at the last mutation, not a continuously checkpointed clock. The host deliberately resumes. Player and host session hashes survive so browsers with valid tokens can reconnect. Presence and bots' active controllers do not survive. Ended rooms stay stored and can be lazily loaded by known code, but disappear from the normal room listing after restart until loaded. Corrupt rooms are logged and skipped on boot; invalid database schema versions are refused. Back up through the [online backup script](../README.md#backup-and-restore), not by copying a live SQLite file.

## Client session layer

`client/src/core/session.ts` owns socket lifecycle, reconnect/backoff, stable pending-command IDs, acknowledgement timeout, role hooks and replacement snapshots. Pending commands retry only after a fresh reconnect view. An unacknowledged command triggers reconnect after 10 seconds; transport retries continue with a capped backoff. Auth/room refusals stop retries and can clear invalid credentials. A full page reload loses local pending commands, so screens must inspect the authoritative state after reconnect instead of assuming failure means nothing applied.

`client/src/core/storage.ts` keeps host tokens, room-specific player tokens and per-room device IDs in localStorage, with an in-memory fallback and warning when storage fails. Identity is scoped to the browser origin. `client/src/core/clock.ts` estimates clock offset from snapshots and time-sync round trips. `client/src/core/rest.ts` handles typed REST and host authentication. `client/src/core/audio.ts` synthesises TV-only cues from state transitions and local countdowns, suppressing initial/reconnect replay. See the [client layer API](../client/src/core/README.md) for hook signatures.

## Module map and ownership

Ownership here means responsibility for future changes; this documentation slice changes none of these modules.

| Paths | Responsibility |
| --- | --- |
| `shared/src/` | Foundation contracts: schemas, money, constants, commands, views and REST/socket types. |
| `server/src/config.ts`, `server/src/index.ts`, `server/src/compose.ts` | Configuration, process lifecycle and composition. |
| `server/src/domain/`, `server/src/contracts/` | Server-only state/invariants and module interfaces. |
| `server/src/engine/` | Phase/stage legality, roster/setup/flow, receipts, ledger changes. |
| `server/src/scoring/`, `server/src/awards/` | Pure scores, competition ranks, tiebreak ordering, awards/stats. |
| `server/src/views/` | Pure host/display/player projections and secrecy tests. |
| `server/src/persistence/` | SQLite schema, validation, transactions and durable storage. |
| `server/src/runtime/` | Room lifecycle, credentials, presence, timer scheduling, socket auth/fanout. |
| `server/src/http/` | REST, host auth/rate limits, bank/media handling, exports and static serving. |
| `client/src/core/` | Shared session, clock, credentials, REST, UI primitives, audio/effects. |
| `client/src/host/` | Host login/rooms, show controls, roster, settings, questions and recovery. |
| `client/src/display/` | TV show, fullscreen/wake-lock conveniences and podium presentation. |
| `client/src/player/`, `client/src/join/` | Guest joining, team choice, suggestions and official bids. |
| `server/src/bots/`, `simulator/` | Server bot controller and real-protocol CLI fleets/demo; no hidden-price access for player strategies. |
| `content/` | Bank, research, photos, original fallbacks and offline editorial validator. |
| `scripts/`, `Dockerfile`, `docker-compose.yml` | Start/preflight/backup/deployment tooling and container. |
| `server/src/integration/`, `e2e/`, `playwright.config.ts` | Full-server integration helpers/tests; Chromium and WebKit party flows, screen-layout checks, and browser project configuration. |
| `README.md`, `docs/`, `.env.example` | Operational/developer guidance and documentation consistency check. |

## Add a question type

1. Extend the discriminated content/resolved/public question types and Zod validation in `shared/src/content.ts` and `shared/src/views.ts`. Update commands/bid values, constants/settings and timers if the new type needs them. Official rounds are a fixed tuple; a new official type is a schema/design change, not just an extra bank entry.
2. Add scoring in `server/src/scoring/`, engine presentation/bidding/reveal/results rules and legal transitions in `server/src/engine/`. Update domain invariants, persistence validation and schema-version handling for saved rooms that lack new fields. Preserve integer cents and deterministic context inputs.
3. Update content resolution in `server/src/http/content.ts` and the allowlisted projections. Prove every pre-reveal stage omits answers; never compensate for a leak by hiding UI elements.
4. Add host, TV and phone rendering, including enabled controls, reduced-motion presentation, countdown and audio mapping where appropriate. Extend state catalogues and bot strategy/demo flow. Catalogues/test fixtures must stay outside production imports.
5. Update bank examples and the standalone content validator, then add focused engine/scoring/view tests, a live protocol test and browser coverage; use the [documented checks](../README.md#development-and-checks). Update the host/content guides with actual labels and rules.

## Add a host command

Add its strict schema to `shared/src/commands.ts`, including the commandId inherited from the command helper. Implement type legality in `server/src/engine/legality.ts`, then payload legality and a pure transition in the relevant engine module. Return a typed refusal without changing state when illegal. Use the existing transaction wrapper for versioning/receipts; never save or broadcast from the engine. If new I/O is necessary, add a typed context/contract dependency and prepare it in the runtime before applying the transition.

Project any new safe UI state deliberately and add the real control in `client/src/host/`, using legalCommands and pending/live guards. Confirm destructive actions. Test valid/invalid phases, permission refusal, retry with the same ID, conflicting ID reuse, persistence failure and public secrecy where relevant. If the command returns data (as rejoin does), define retry behaviour explicitly rather than relying on a notice. Update this module map and the [host manual](host-manual.md).

## TV announcer

Only the TV plays sound. The local holiday track combines instrumental arrangements of Jingle Bells, Deck the Halls and We Wish You a Merry Christmas. The voice is the Ryan preset of Qwen3-TTS 1.7B CustomVoice. The standard round prompts are bundled with the client. The server keeps answer-bearing clips in `content/announcer` and looks them up by the SHA-256 of the exact UTF-8 line.

`GET /api/rooms/:code/announcement?version=…` accepts a room and optional snapshot version. The server derives the words from the public display projection via `shared/src/dialogue.ts`. The price reveal reads the actual total. Results match each winner's team ID to its public answer for that attempt. Tied bids are grouped by amount. Higher/lower winners get their choice called out, and the champions get their final point total.

The TV requests the winning bid as soon as results appear and lets the retail price finish first. Both ends check the current public words after generation. A mixer update or a move to standings with the same results can finish the call. A changed result, another question or hidden information cannot reuse it.

1. The server first looks for an exact recorded line. The bundled products, retail prices and standard prompts work offline without Python.
2. An optional Qwen worker generates new lines locally using FFmpeg. It receives public sentences over stdin and has no listening port. Up to four requests can be pending, including the one in progress. Identical requests share work. The server keeps 16 recent clips in memory, retries a failed worker once within a nine-second budget and discards late replies.
3. If live generation fails, the server can play Ryan's original name-only result or podium recording where available. With no matching recording, the TV only uses an enhanced local English voice. If none is installed it skips the line. Music and effects remain independent.

For the optional worker on Apple silicon, install FFmpeg with libmp3lame, then prepare Python and the weights once from the project root. This example uses uv and Python 3.12.

```sh
uv venv --python 3.12 data/voice/venv
uv pip install --python data/voice/venv/bin/python 'mlx-audio==0.6.13' soundfile
data/voice/venv/bin/python -c "from huggingface_hub import snapshot_download; snapshot_download('mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-4bit', local_dir='data/voice/model', ignore_patterns=['*.md','*.onnx','*.py'])"
export ANNOUNCER_PYTHON="$PWD/data/voice/venv/bin/python"
export ANNOUNCER_MODEL="$PWD/data/voice/model"
scripts/start-party.sh
```

The model directory must contain the speech tokenizer as well as the weights. To reuse that setup on later starts, put both absolute paths in the local `.env`. Leave the variables unset for a portable server or the standard Docker image. The [host manual](host-manual.md#tv-sound) covers the three independent room controls.
