# Shared client layer

Import from `../core` in a screen. The barrel imports the kit CSS. The foundation already bundles Bebas Neue and Inter. Never import server or question-bank data into a screen. All prices passed to these APIs are integer cents.

## Sessions and credentials

`usePlayerSession(roomCode, options?)`, `useHostSession(roomCode, options?)`, and `useDisplaySession(roomCode, options?)` own their socket lifecycle. Use one role hook per screen. Room codes are normalized. They return:

- `status: ConnectionStatus`: `connecting`, `live`, `reconnecting`, or `refused`; `reason: AppError | null` explains a refusal.
- `view`: the complete typed `PlayerView`, `HostView`, or `DisplayView`, initially null. Older versions are ignored; equal/newer snapshots replace the whole view. A retained view while reconnecting is presentation only.
- `connectionEpoch`: changes on every socket connection; use it to suppress replayed effects.
- `clock: ServerClock`, `pendingCount`, `storageWarning`, `needsCredentials`, and `rest: RestClient`.
- `subscribeNotices(listener)`: returns an unsubscribe function. Subscribe in an effect. Notices are optional effects, never state authority.
- Host/player only: `send(command)` returns `Promise<Ack<HostCommandData>>` / `Promise<Ack>`. Accepts `HostCommandInput` / `PlayerCommandInput`, without `commandId`. Display has no `send`.
- Player only: `join(name)` generates/reuses the per-room device ID and saves the returned credentials; `rejoin(location)` reads the shared canonical `rejoinToken` query and exchanges/saves it. After success, remove that query with your router's replace operation. A stored session connects immediately without another name form.

```tsx
const session = usePlayerSession(roomCode);
const [bid, setBid] = useState<number | null>(null);
useEffect(() => session.subscribeNotices(notice => {
  if (notice.event.type === 'bid.locked') setConfirmation('Bid locked');
}), [session.subscribeNotices]);

// Render your name form when needsCredentials is true; its submit calls await session.join(name).
// Always show the banner, including its storage warning.
return <ShowTheme surface="phone">
  <ConnectionBanner status={session.status} reason={session.reason}
    storageWarning={session.storageWarning}/>
  <MoneyInput label="Your regular retail price" valueCents={bid} onValueChange={setBid}/>
  <Button disabled={session.status !== 'live' || session.pendingCount > 0 || bid === null}
    onClick={async () => {
      if (bid === null) return;
      const ack = await session.send({ type: 'bid.submit', value: { kind: 'price', amountCents: bid } });
      setConfirmation(ack.ok ? 'Locked in' : ack.error.message);
    }}>Lock bid</Button>
</ShowTheme>;
```

The hook adds transport availability, not game legality. Host buttons should use `view.legalCommands`; player screens use their private view and stage. Do not infer host legality yourself.

Pending commands retain an immutable payload and one ID for their entire lifetime. They wait for a fresh reconnect snapshot, then retry. A lost acknowledgement triggers reconnect after 10 seconds. Backoff is unlimited, capped at 15 seconds, with jitter. Online, visible, and pageshow events refresh even a stale apparently connected socket. Unmounting or changing identity explicitly resolves pending promises with a failure explaining that a command may already have applied; keep the role hook mounted while navigating panels. Commands are not persisted across a full browser reload. The server's snapshot remains authoritative after reload.

`SessionHookOptions` accepts `rest` and every `SessionOptions` field: `credentials`, `socketFactory`, `createId`, `now`, `random`, `retryBaseMs`, `retryMaxMs`, and `acknowledgementTimeoutMs`. Keep injected functions/instances stable. Defaults need no setup.

For non-React integration/tests, `createSession(role, auth, options?)` returns a `RoleSession<R>` with `start()`, `stop()`, `getSnapshot()`, `subscribe()`, `subscribeNotices()`, `send()` and `clock`. Its snapshot type is `SessionSnapshot<R>`; use `SessionSocket`, `SessionEvents`, and `SocketFactory` to inject a socket. `send` takes `never` for a display session.

```ts
const session = createSession('display', { role: 'display', roomCode: 'ABC234' });
const unsubscribe = session.subscribe(() => renderSnapshot(session.getSnapshot()));
session.start();
// On disposal:
unsubscribe(); session.stop();
```

`credentials` is the default `CredentialStore`. `createCredentialStore(options?: CredentialStoreOptions)` creates an isolated store; pass `storage: null` for memory only. Available methods are `getDeviceId(room)`, `getPlayer(room)`, `setPlayer(room, response)`, `clearPlayer(room)`, `getHostToken(room?)`, `setHostToken(token, room?)`, `clearHostToken(room?)`, `rejectHostToken(token, room)`, `subscribe(listener)`, and `getRevision()`. `warning` is null or `STORAGE_WARNING`. Device IDs survive clearing a refused player token. Host login saves a room-independent token for REST; host sessions also save a room-specific copy. A rejected host credential clears every stored copy of that token. Tokens/device IDs use namespaced, uppercase room keys. `createClientId()` produces a 128-bit random ID, including on HTTP LAN pages where `crypto.randomUUID` is unavailable.

```ts
const store = createCredentialStore({ storage: localStorage });
const device = store.getDeviceId('ABC234');
store.setPlayer('ABC234', { playerId, playerToken });
const resumed = store.getPlayer('ABC234');
store.clearPlayer('ABC234'); // Explicit local sign-out; preserves device.
const operationId = createClientId();
```

**Handshake contract gap:** shared contracts specify refusal but no Socket.IO `connect_error.data` format. The client recognizes shared `AppError` as `error.data`, `{ error: AppError }` as `error.data`, or an error object with `code`/`message`. `UNAUTHORIZED`/`FORBIDDEN` clear credentials; these and `ROOM_NOT_FOUND`, `NOT_FOUND`, `BAD_REQUEST` stop retries. Ordinary transport errors retry forever. The gateway must attach the shared error object to distinguish refusal from an outage; no string-message heuristics are used.

## REST

`createRestClient(options?: RestClientOptions)` returns a `RestClient`. Options: `fetch` (fake for tests), `baseUrl` (defaults to same origin), `credentials`, and `hostToken: () => string | null`. Privileged requests attach `Authorization: Bearer …`. Public requests do not carry credentials. Errors reject with `RestError`, exposing shared `error: AppError`, `code`, `message`, and HTTP `status` (0 for network failure). `readAppError(unknown)` extracts a shared error or returns null.

```ts
const api = createRestClient();
try {
  await api.login(password); // Saves token; use before mounting a selected room's host session.
  const { rooms } = await api.listRooms();
  const { roomCode } = await api.createRoom({ settings: { teamCapacity: 4 } });
} catch (error) {
  if (error instanceof RestError) showError(error.error.message);
}
```

Every method is typed directly from `shared/src/rest.ts`:

| Exported client method / example | Result |
| --- | --- |
| `api.health()` | health/version/uptime |
| `api.login(password)` | host token, automatically saved |
| `api.verifyHost()` | current token verification |
| `api.network()` | LAN addresses and public base URL |
| `api.listRooms()` / `api.createRoom({})` | rooms / room code |
| `api.publicRoom(roomCode)` | public join capacity |
| `api.join(roomCode, { name, deviceId })` | player credentials, automatically saved |
| `api.rejoin(roomCode, { rejoinToken })` | rotated player credentials, automatically saved |
| `api.exportJson(roomCode)` / `api.exportCsv(roomCode)` | typed JSON / CSV text |
| `api.addBots(roomCode, 22)` / `api.removeBots(roomCode)` | player IDs |
| `api.getBank()` / `api.replaceBank(bank)` / `api.resetBank()` | host-only bank operations |
| `api.uploadImage({ field: 'image', filename, mimeType, bytes })` | stored filename; multipart, no manual content-type header |
| `api.media(filename)` / `api.mediaUrl(filename)` | bytes + content type / encoded local URL |

The lower-level `api.request('GET /api/rooms/:code/public', { code: roomCode })` is exhaustive over `RestContract`; request bodies/route parameters are required by its type. Unlike the named `login`, `createRoom`, `join`, and `rejoin` helpers, raw `request` does not automatically save successful credentials.

## Clock and countdown

`ServerClock` measures the offset from snapshots and RTT-midpoint `time:sync` responses. It uses low-latency sample medians and smoothing. `offsetMs`, `ready`, and `now()` are readable; `observeSnapshot(serverNow, receivedAt?)` and `observeSync(serverNow, sentAt, receivedAt?)` support injected transports. The session owns syncing. `remainingTime(timer, serverNow)` is pure math. `CountdownTracker.sample(timer, serverNow, key?)` suppresses backward jitter while honoring authoritative deadline changes such as extension/reopen.

`useCountdown(timer: TimerState | null, clock, options?: CountdownOptions)` returns `CountdownValue`: `remainingMs`, ceiling `seconds`, clamped `progress` (0–1), `urgent` (last five seconds), and `paused`. Pass a question/attempt key and `live` status. Pause freezes the server's remaining time. Expired values are zero. `onCue` optionally receives `countdown_tick` once per observed second boundary and `final_five` once per question/attempt key. Hidden-page time is not replayed; reconnect should change the key. An authoritative extension may increase the display; clock smoothing alone cannot.

```tsx
const active = session.view?.activeQuestion;
const timer = active && 'timer' in active ? active.timer : null;
const countdown = useCountdown(timer, session.clock, {
  key: `${active?.id}:${active?.attempt}:${session.connectionEpoch}`,
  live: session.status === 'live',
});
return <Countdown value={countdown}/>;
// Pure helpers:
const estimate = remainingTime(timer, session.clock.now());
const tracked = new CountdownTracker().sample(timer, session.clock.now(), 'q1:1');
```

## Theme and component kit

`ShowTheme` wraps each screen. `ShowThemeProps` accepts `surface: ShowSurface` (`phone`, `host`, `tv`) and an optional `reducedMotion` override. Phone/host targets are at least 48px. TV type scales with viewport width (36px body at 1080p, 72px at 4K); a screen still owns its layout and overflow. `themeTokens` exposes palette, bundled font names, minimum target, scale references and radius. CSS variables `--show-unit`, `--show-space`, `--show-radius` permit local sizing; `StyleVariables` types custom-property style objects. `useReducedMotion()` observes the system preference and inherits the theme override.

```tsx
<ShowTheme surface="tv"><Marquee><h1 className="show-title">Winter Price Party</h1></Marquee></ShowTheme>
const still = useReducedMotion();
const titleColour = themeTokens.colours.gold;
const customStyle: StyleVariables = { '--show-unit': '20px' };
```

| Exports | Minimal usage |
| --- | --- |
| `Button`, `ButtonProps` | `<Button variant="primary" busy={saving} onClick={save}>Save</Button>`; also secondary/danger, native button props |
| `Input`, `InputProps` | `<Input label="Team name" hint="Up to 24 characters" error={error} value={name} onChange={change}/>` |
| `MoneyInput`, `MoneyInputProps` | `<MoneyInput label="Bid" valueCents={bid} onValueChange={(cents, raw) => setBid(cents)}/>`; decimal keypad, invalid/incomplete text emits null, never rounded |
| `formatCents`, `parseDollarAmount` | `formatCents(2499)` → `$24.99`; `parseDollarAmount('24.99')` → `2499`; strict shared range/grammar |
| `Card`, `Panel` | `<Card>Content</Card>`; `<Panel title="Roster">Content</Panel>` |
| `TeamIcon` | `<TeamIcon icon="reindeer" colour="red"/>`; all ten shared keys, original inline SVG |
| `TeamBadge` | `<TeamBadge team={team} compact/>`; accepts name/icon/colour |
| `PlayerChip` | `<PlayerChip player={player} captain connected={false}/>`; connection status is optional, host-only when known |
| `ConnectionBanner` | `<ConnectionBanner status={session.status} reason={session.reason} storageWarning={session.storageWarning}/>` |
| `Toast`, `ToastProps` | `<Toast message="Saved" tone="success" onDismiss={dismiss} durationMs={6000}/>`; tone info/success/error; zero duration stays visible |
| `ConfirmDialog`, `ConfirmDialogProps` | `<ConfirmDialog open={open} title="Reset?" onCancel={close} onConfirm={reset} destructive>Clear all scores?</ConfirmDialog>`; close from the caller after successful confirmation; traps/restores focus, catches async failures |
| `PriceDisplay` | `<PriceDisplay cents={revealedCents} label="Regular retail price"/>`; null displays an unrevealed value; rolls between actual supplied values |
| `ScoreCounter` | `<ScoreCounter points={team.totalPoints}/>`; reduced motion shows final value immediately |
| `useAnimatedNumber` | `const points = useAnimatedNumber(total, 600)`; for custom counters, reduced-motion aware |
| `Countdown`, `CountdownValue` | `<Countdown value={countdown}/>`; text plus bar, urgent styling and paused label |
| `ProductCard` | `<ProductCard product={publicProduct} quantity={2}/>`; fixed 4:3 image region; always shows retailer and regular-price rule; optional children for revealed prices |
| `CategoryIllustration` | `<CategoryIllustration category="grocery"/>`; original bundled SVG for every category |
| `QRCode` | `<QRCode value={view.joinUrl} size={256} label="Scan to join"/>`; local SVG generation, includes quiet zone; supply a nonempty QR-encodable string |
| `JoinQRCode` | `<JoinQRCode publicBaseUrl={baseUrl} roomCode={roomCode}/>`; canonical shared URL plus a clickable fallback |
| `buildPlayerPageUrl`, `parseRejoinToken` | `buildPlayerPageUrl(baseUrl, roomCode, optionalToken)`; `parseRejoinToken(location)` |
| `Podium` | `<Podium place={1} team={team} prize={prizeName}><p>{memberNames}</p></Podium>` |
| `Marquee` | `<Marquee>Welcome</Marquee>`; 24 inexpensive animated light elements |
| `Snowfall` | `<Snowfall count={28}/>` inside a positioned theme; bounded at 48 flakes |
| `Ornament`, `WrappedPresent` | `<Ornament colour="gold"/>`, `<WrappedPresent/>`; decorative original inline SVG |
| `Confetti` | `<Confetti active={celebrating} burstKey={revealId}/>`; changing key restarts one bounded burst; still celebration with reduced motion |

Product images are allowed only from the current origin. Missing, failed, malformed, or cross-origin images show the category illustration without changing the frame. The card accepts only `PublicProduct`, never a private bank product. Effects use transforms/opacity, bounded element counts, no continuous JS particle loops, and hide no information in reduced-motion mode. Snowfall/Confetti are pointer-transparent decoration; place meaningful content as siblings (confetti children are optional noninteractive celebratory copy).

## Sound (TV only)

The display mixes three tracks after a user gesture. Each of `settings.audio.music`, `announcer` and `effects` defaults to enabled when omitted. Each channel multiplies master volume by its own gain (`musicVolume`, `announcerVolume`, `effectsVolume`). Gains range from 0 to 1 and default to 1 for older rooms. Muting a channel or the master preserves those settings. The original synthesized effects use the effects gain. The music bed plays continuously and dips while the voice is speaking.

`soundtrack.ts` plays short shared instructions from the local MP3 using offsets in `sounds/announcer.json`. Product introductions, revealed totals, winning bids and podium places come from `dialogue(displayView)`. That function is shared with the server. The TV can load the winning bid while the retail price is playing, then play the two in order. Disconnecting, disabling speech, muting or starting the next question cancels both. See [TV announcer](../../../docs/architecture.md#tv-announcer) for the server and on-device fallbacks.

`createAudioEngine(options?: AudioEngineOptions)` creates an `AudioEngine`. It exposes `unlock(): Promise<boolean>`, `isUnlocked`, `play(cue)`, `setVolume(0..1)`, `setMuted(boolean)`, and `close(): Promise<void>`. The optional `createContext` injects a Web Audio double for tests. Every shared sound cue has an original synthesized motif. Before unlock, while suspended, or while muted, cues are discarded, never queued. `unlock` must be called directly from a user gesture; it can be called again if the browser suspends audio.

`deriveSoundCues(previous: DisplayView | null, next, { reconnected? })` is pure. A missing baseline, reconnect, old version or repeated version yields no cues. Mapping: added players → player_joined; round intro/final intro → intro; newly locked team → bid_locked; all-over bids revealed → overbid; each price reveal/item/total step → price_reveal; results prefer exact_price_jackpot, then correct (qualifying/correct), then overbid; leaderboard/final standings → leaderboard; each podium place → winner. Preview/presenting/bidding/closed, ordinary bids reveal, awards and ended have no standalone motif in the shared cue list. Reopen/rebid reset countdown state without inventing a sound. Countdown sounds belong to `useCountdown`, not notice/server events.

`useDisplayAudio(session: DisplayAudioSession, engine)` wires settings, transition cues, connection baselines and countdown cues together. Returns the same `CountdownValue`; render that rather than creating a second audible countdown. Mount once on the TV and never in host/phone screens. Initial or reconnect views are silent even when they contain a later game stage.

```tsx
const session = useDisplaySession(roomCode);
const [engine] = useState(() => createAudioEngine());
const [soundReady, setSoundReady] = useState(false);
useEffect(() => () => { void engine.close(); }, [engine]);
const countdown = useDisplayAudio(session, engine);
return <ShowTheme surface="tv">
  <ConnectionBanner status={session.status} reason={session.reason}/>
  {!soundReady && <Button onClick={async () => setSoundReady(await engine.unlock())}>Enable sound</Button>}
  <Countdown value={countdown}/>
</ShowTheme>;
// For custom integration, deriveSoundCues(previous, next).forEach(engine.play).
```

The screen decides fullscreen, toast wording, legal controls, podium/member layouts, and URL cleanup after rejoin. The shared layer does not navigate routes or apply game mutations locally.
