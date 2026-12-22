# Independent audit of the owner's original requirements

Audited base: `71af22a568689dd6cb9df7c95d5f94fc3aec3cd1`, December 5, 2026. Scope: the owner's `requirements.md` sections 2–22, beside the fleet run's `spec.md`. Both documents were read; implementation evidence below takes precedence over the distilled specification. Concurrent slices are not present in this worktree and receive no advance credit.

This historical audit reviewed source, tests, the product bank and its research log. Only the report structure check ran. A `met` rating reflects evidence in code or test assertions. A `cannot verify` rating marks questions that source inspection could not settle. Gap identifiers link partial and unmet requirements to the prioritized gaps below.

## 2. Game requirements

| Requirement | Verdict | Evidence |
| --- | --- | --- |
| Game name | met | `client/src/display/screen.tsx` Lobby/topline and `client/src/player/phone-frame.tsx` show The Price Is Right: Christmas Edition. |
| Accommodate 22 adults | met | `server/src/integration/roster-auth.test.ts` registers 22 devices; `simulator/game.test.ts` runs 22 players. No age/account workflow is imposed. |
| Default six teams, four of four and two of three | met | `shared/src/settings.ts` DEFAULT_GAME_SETTINGS: six teams, capacity four; `simulator/game.test.ts` asserts `[4,4,4,4,3,3]`. Human guests choose seats; this is supported, not forcibly balanced. |
| Duration 45–60 minutes | cannot verify | `shared/src/constants.ts` ROUNDS supplies only 465 seconds of default bidding; host narration, reveals and social time determine the rest. No timed human rehearsal evidence in the repository. |
| USD | met | `shared/src/money.ts` formats US dollars; prices and bids are cents. |
| English | met | `client/src/{host,display,player}/screen.tsx` and join copy are English. |
| Mobile browser; no app or account | met | `client/src/router.tsx`, `client/src/join/index.tsx`, player name/session flow require a browser and display name only. |
| All teams continue; no elimination | met | `server/src/engine/flow.ts` activate defaults eligibility to live teams; only tiebreakers restrict the group. |
| Entertainment, competition, humor, suspense, festivity | met | `client/src/display/screen.tsx` preview/reveal/finale scenes, playful copy, scores and Christmas effects implement this intent; audience enjoyment remains subjective. |
| Configure team count/capacity before start | met | `client/src/host/settings.tsx` SettingsPanel; `server/src/engine/setup.ts` updateSettings. |
| Configure timers/scoring before start | met | Same SettingsPanel edits all timer and scoring fields; DEFAULT_GAME_SETTINGS contains defaults. |

## 3. Three synchronized interfaces

| Requirement | Verdict | Evidence |
| --- | --- | --- |
| Three screens synchronized in real time | met | `server/src/runtime/gateway.ts` createGateway broadcasts projected state; `server/src/integration/roster-auth.test.ts` asserts consistent roster across 30 clients including all roles. |
| A: private host console, hidden from guests/TV | met | `server/src/http/app.ts` host middleware; `server/src/views/index.ts` projectHost vs projectDisplay/projectPlayer; role-denial integration test. Host must still keep its physical window off the TV. |
| Host creates room | met | `client/src/host/index.tsx` room creation; `server/src/runtime/rooms.ts` createRoom. |
| Host generates room code and QR | met | `server/src/runtime/rooms.ts` creates room code; `client/src/host/screen.tsx` renders QRCode from joinUrl. |
| Host views players and teams | met | `client/src/host/roster.tsx` RosterPanel. |
| Host renames teams | met | RosterPanel sends `team.rename`; `server/src/engine/index.ts` handles it. |
| Host moves players | met | RosterPanel sends `player.move`; `server/src/engine/roster.ts` movePlayer enforces capacity. |
| Host assigns/changes captains | met | RosterPanel and engine `setCaptain`. |
| Host removes unwanted/disconnected players | met | RosterPanel displays connection state and sends `player.remove`; engine removePlayer tombstones them. |
| Host locks/reopens registration | met | `client/src/host/roster.tsx` registration controls; engine `registration.set`. |
| Host starts game | met | `client/src/host/play.tsx` PlayPanel; `server/src/engine/flow.ts` `game.start`. |
| Host previews upcoming questions and prices | met | PlayPanel “Coming next” and QuestionsPanel in `client/src/host/questions.tsx`; projectHost includes lineup and actualTotalCents. |
| Host starts countdown | met | PlayPanel `bidding.open`; flow openBidding. |
| Host pauses/resumes countdown | met | PlayPanel buttons; flow `timer.pause`/`timer.resume`; `server/src/integration/recovery.test.ts`. |
| Host extends countdown | met | PlayPanel +seconds; flow `timer.extend`; recovery integration test checks deadlines. |
| Host monitors submissions | met | PlayPanel live bid monitor uses lockedBids and eligible teams. |
| Host manually closes bidding | met | PlayPanel Close; flow closeBidding. |
| Host reveals correct prices | met | PlayPanel flow actions; flow `price.reveal`/`price.revealNext`. |
| Host advances question/round | met | `server/src/engine/flow.ts` `game.next` and `round.begin`, exposed by PlayPanel. |
| Host skips or invalidates question | met | `client/src/host/recovery.tsx` RecoveryPanel invalidation without replacement skips; flow invalidate voids prior points. |
| Host corrects scores with audit log | met | RecoveryPanel requires reason for `score.adjust` and displays audit/ledger; flow appends score event. |
| Host shows leaderboard | met | PlayPanel `leaderboard.show`; DisplayScreen Standings. |
| Host initiates tiebreaker | met | PlayPanel prizeTies buttons; flow `tiebreaker.start`. |
| Host ends/resets game | met | RecoveryPanel confirmations; flow `game.end`/reset. |
| Host exports final results | met | RecoveryPanel JSON/CSV downloads; `server/src/http/app.ts` export routes. |
| B: fullscreen, read-only TV | met | `client/src/display/browser.ts` fullscreen handling; `server/src/runtime/gateway.ts` rejects display mutations. |
| TV 16:9 | met | `client/src/display/display.css` .tv-stage uses a fixed 16:9 proportional stage. |
| TV readable from 10–15 feet | cannot verify | CSS scales type, but physical screen size and viewing-distance inspection were not performed. DOM tests cannot establish readability. |
| Animated Christmas welcome | met | DisplayScreen Lobby, Snowfall, WrappedPresent; `client/src/display/display.css` entrance effects. |
| Room code and scannable QR | met | Lobby renders roomCode and QRCode(joinUrl); `client/src/core/effects.tsx` QRCode encodes modules with quiet zone. Actual party scan remains untested here. |
| Registration team/player names | met | DisplayScreen Lobby uses teamMembers and live view.players. |
| Round introductions | met | DisplayScreen RoundIntro shows round name, number and scoring. |
| High-quality product photographs | cannot verify | `content/bank.json` references 46 local JPGs; research log records dimensions (five Costco images 600×600). Image accuracy and appearance on a physical TV were not independently visually inspected. |
| Product names/specifications/quantities | met | `client/src/display/products.tsx` ProductFeature and ProductGrid show names, package sizes, quantities and selected specs. Grid intentionally abridges specs; phones retain detailed cards. |
| Large countdown timers | met | DisplayScreen Question renders Countdown in .tv-timer; `client/src/display/display.css`. |
| Team submission status | met | DisplayScreen TeamStatusRail/TeamPodiums use lockedTeamIds. |
| Locked team bids | met | TeamPodiums displays answers only when present in staged public view. |
| Dramatic actual-price reveal | met | PriceReveal, PriceDisplay and .tv-price-payoff animation; `client/src/core/audio.ts` price_reveal motif. |
| Points per question | met | TeamPodiums renders result.points via ScoreCounter. |
| Animated leaderboard | met | Standings/LeaderboardScore, animated ScoreCounter and leaderboard CSS. |
| Round transitions | met | DisplayScreen switches to RoundIntro; flow game.next enters round_intro. |
| Final winner and podium | met | `client/src/display/winners.tsx` Winners/ WinnerCard, DisplayScreen Finale. |
| No answers until host reveal | met | `server/src/views/index.ts` publicActive only includes staged revealedPrices; `server/src/views/secrecy.test.ts` and integration secrecy assertions. |
| C: responsive mobile-first controller | met | `client/src/player/player.css`, PhoneFrame, BidControls with large targets and responsive layout. Actual mobile engines are separately unverified in §21. |
| Join by QR or room code | met | JoinScreen normalizes code and routes to `/play/:roomCode`; player route accepts QR destination. |
| Enter display name | met | PlayerScreen name form calls join; server validates names. |
| Create/join team | met | PlayerScreen TeamPicker sends team.create/team.join. |
| View teammates | met | TeamRoster renders member PlayerChips. |
| Identify captain | met | TeamRoster passes captain flag; controller identifies captain role. |
| View current question | met | PlayerScreen QuestionContent and product cards/summary. |
| Synchronized countdown | met | `client/src/core/clock.ts` ServerClock/useCountdown; player route feeds same server deadline. |
| Enter suggested retail price | met | `client/src/player/bid-controls.tsx` BidControls price input parses cents. |
| Submit suggestions privately to captain | met | BidControls suggestion.set; projectPlayer ownTeam contains team-only suggestions, including captain's view. |
| Participate in higher/lower | met | BidControls renders Higher/Lower choice buttons and sends choice values. |
| See own locked answer | met | QuestionContent shows ownTeam.lockedBid in “Locked in” status card. |
| View results and standings | met | PlayerScreen results/Standings and Finale. |
| Reconnect automatically | met | `client/src/core/session.ts` RoleSession reconnect, credentials and full-snapshot recovery; player session tests. |
| Only captain submits official bid | met | `server/src/engine/index.ts` applyPlayerCommand NOT_CAPTAIN guard; roster-auth integration assertion. |
| Suggestions visible only to team | met | projectPlayer ownTeam and gateway receives(team); projectHost/projectDisplay omit suggestions. |
| Immediate visual lock confirmation | met | QuestionContent status card and BidControls success state; `client/src/player/player.test.tsx`. Confirmation follows authoritative acknowledgment/state. |

## 4. Registration and lobby

| Requirement | Verdict | Evidence |
| --- | --- | --- |
| Host creates room, unique six-character code | met | `server/src/runtime/rooms.ts` createRoom excludes occupied codes; shared identity/constants constrain six characters. |
| TV QR and join URL, guests scan to name form | met | DisplayScreen Lobby; QRCode; `client/src/player/index.tsx` credential/name route. |
| Name then create/join a team | met | PlayerScreen first renders name form, then TeamPicker for registered player. |
| First team member is captain | met | `server/src/engine/roster.ts` movePlayer sets captain when null; player team.create moves creator immediately. |
| Teams fill live on TV | met | gateway snapshot fanout and DisplayScreen Lobby roster. |
| Host reviews, locks registration, starts | met | RosterPanel; `server/src/engine/flow.ts` game.start closes registration and requires two populated teams. |
| Six named defaults | met | `shared/src/constants.ts` DEFAULT_TEAM_NAMES contains all six verbatim; TeamPicker offers unused names. |
| Custom names | met | TeamPicker text entry and engine uniqueName. |
| Distinct colors and Christmas icons | met | engine createTeam selects unused color/icon slot; `client/src/core/art.tsx` TeamIcon. |
| Server-enforced capacity | met | movePlayer guard applies to host and player moves; roster-auth integration test rejects both full-team paths. |
| No accidental duplicate registration | met | engine registerPlayer matches deviceId; roster-auth test asserts same playerId and 22 total. |
| Refresh restores session | met | `client/src/core/storage.ts`, `client/src/player/index.tsx`, `client/src/player/session.test.tsx`. |

## 5. Format

| Requirement | Verdict | Evidence |
| --- | --- | --- |
| Four rounds, 15 questions, optional tiebreakers | met | `content/bank.json` lineup.rounds and tiebreakers; `server/src/integration/game.test.ts` asserts all 15. |
| Come On Down: five, 30s | met | `shared/src/constants.ts` ROUNDS, settings single=30, bank round1 five ids. |
| Santa's Shopping Cart: three, 45s | met | ROUNDS, settings cart=45, bank round2 three ids. |
| Naughty or Pricey: six, 15s | met | ROUNDS, settings higherLower=15, bank round3 six ids. |
| Showcase Showdown: one, 90s | met | ROUNDS, settings showcase=90, bank round4 one id. |
| Configurable timers | met | SettingsPanel and engine updateSettings. |
| Host-paced, no automatic advancement | met | `server/src/runtime/rooms.ts` armTimer only expires bids; flow advances on host commands. Local decorative animations do not advance game phase. |

## 6. Round 1 — single products

| Requirement | Verdict | Evidence |
| --- | --- | --- |
| One product, photo/brand/name/size/quantity/specs | met | `client/src/display/products.tsx` ProductFeature single default quantity=1, packageSize/specs; player ProductCard. Quantity one is implicit for singles. |
| Closest without going over | met | `server/src/scoring/index.ts` createScoring.scoreClosest filters amounts <= actual. |
| Five official questions plus backups | met | `content/bank.json` round1 and lineup.backups include single questions. |
| Exact 200; places 100/60/30; others/over zero | met | DEFAULT_GAME_SETTINGS standard; scoreClosest and `server/src/scoring/index.test.ts`. |
| Exact replaces placement | met | scoreClosest uses `exact ? rules.exact : rules.places[rank - 1]`. |
| Identical qualifying bids tie with competition ranking | met | scoreClosest rank counts strictly higher qualifying bids; scoring tests cover identical bids. |
| All submitted bids over: one secret rebid | partly | **G2:** `server/src/engine/legality.ts` allows price.reveal on first all-over attempt as well as rebid.start; `client/src/host/play.tsx` explicitly permits declining the rebid. Mechanism exists, promised second chance is not enforced. |
| Second all-over earns zero | met | rebid.start only legal on attempt 1; scoreClosest returns zero for over amounts. |
| Missing submission zero | met | scoreClosest undefined amount returns missing/0. |

## 7. Round 2 — carts

| Requirement | Verdict | Evidence |
| Collection together, brands/quantities/specs, no prices | met | Display ProductGrid presentation shows quantity/package size and first spec; shipped product names include brands; publicQuestion omits prices. Full specs also appear on phone ProductCards. |
| Christmas Dinner, Christmas Party Supplies, Costco Haul | met | `content/bank.json` cart-christmas-dinner, cart-party-supplies, cart-costco-haul are official lineup. |
| Precise products and quantities | met | Bank item productId/quantity resolve exact packageSize/specs, not generic grocery placeholders. |
| One bid for total; actual sum of items | met | flow actualPrice via scoring.totalPrice; bid.submit stores one BidValue per team. |
| Same standard scoring | met | flow scoreQuestion selects standard rules for cart; scoreClosest. |
| Same required all-over rebid | partly | **G2:** same optional first-attempt bypass as §6 in legalHostType/PlayPanel. |
| Reveal item prices individually before total | met | flow price.reveal/revealNext increments revealedItemCount then totalRevealed; publicActive/revealedPrices exposes only revealed items. |

## 8. Round 3 — higher or lower

| Requirement | Verdict | Evidence |
| Product and proposed price; higher/lower choice | met | DisplayScreen Question, player BidControls choice buttons, `shared/src/content.ts` higher_lower shape. |
| Six questions balanced higher/lower | met | Bank round3 contains six; recorded actual/proposed values yield three higher and three lower; `content/validate.mjs` enforces balance. |
| Default 15 seconds | met | DEFAULT_GAME_SETTINGS timersSeconds.higherLower. |
| Correct 50; wrong/missing zero | met | scoreHigherLower compares choice; default higherLowerCorrect=50. |
| All teams can score | met | scoreHigherLower maps every eligible team independently, no placement cap. |
| No rebid | met | flow closeBidding excludes higher_lower from allOver; legality requires allOver for rebid. |
| Proposed never equals actual | met | shared content validation and scoreHigherLower equality guard; setup validates edits. |
| Large accessible Higher and Lower buttons | met | `client/src/player/bid-controls.tsx` BidControls uses labeled Higher/Lower buttons and aria-pressed; `client/src/core/core.css` sets 48px target minimum. |

## 9. Round 4 — showcase

| Requirement | Verdict | Evidence |
| Four to six high-value products | met | Bank showcase-christmas-home-upgrade contains four: TCL TV, Breville espresso machine, Dyson vacuum, KitchenAid mixer. |
| Individual dramatic presentations, then whole package | met | flow question.presentNext; views publicQuestion slices items; ProductGrid singleShowcaseItem and showcase CSS animation; display.test.tsx asserts sequence. |
| Default 90 seconds | met | DEFAULT_GAME_SETTINGS timersSeconds.showcase. |
| Exact 600; places 300/180/90; others/over zero | met | DEFAULT_GAME_SETTINGS showcase and scoreQuestion selects those rules. |
| Same placement and bid tie rules | met | Same scoreClosest implementation as singles/carts. |
| Same required rebid rule | partly | **G2:** legalHostType still permits first all-over reveal, skipping the second attempt. |
| Cumulative scores | met | flow scoreQuestion appends ScoreEvents and updates totals from non-void ledger. |
| No item prices until bidding closes | met | publicActive only exposes prices at price_reveal/results, after closed and bids_revealed. |

## 10. Tiebreaker

| Requirement | Verdict | Evidence |
| Highest final score tie triggers sudden death | partly | **G3:** flow supports it, but legalHostType final.start does not require resolving first-place ties. PlayPanel says shared places can proceed; Winners awards a shared prize. |
| Mystery product | met | flow tiebreaker.start selects unused lineup.tiebreakers; same preview/presentation stages. |
| Only tied teams | met | flow tie selection and active.eligibleTeamIds; applyPlayerCommand NOT_ELIGIBLE guard. |
| 20 seconds | met | DEFAULT_GAME_SETTINGS timersSeconds.tiebreaker. |
| Smallest absolute difference, going over allowed | met | createScoring.rankTiebreak uses Math.abs and does not discard overbids. |
| Still tied: another product | partly | **G3:** another unused product can be selected, but no forced repeat and only five exist; once exhausted tiebreaker.start returns NOT_FOUND. Final can still accept shared winners. |
| At least five backup tiebreaker products | met | Bank lineup.tiebreakers has five distinct product questions. |

## 11. Question lifecycle

| Requirement | Verdict | Evidence |
| Preview→presentation→bidding/countdown→closed→answers→price→scores/results→leaderboard→next | met | `server/src/engine/flow.ts` and legality.ts implement stages; leaderboard is host-selectable (game.next can also follow results). Requirement interpreted as supported flow, not mandatory showing of every leaderboard. |
| Rebidding, pause, invalidation, recovery branches | met | flow cases rebid.start/timer.pause/question.invalidate/bidding.reopen; integration recovery test covers them. |
| Invalid transitions rejected | met | applyHostCommand calls legalHostType; `server/src/engine/lifecycle.test.ts` exercises refusal paths. |
| No duplicate scoring | met | flow scoreQuestion plus commandReceipts in transact; `server/src/engine/idempotency.test.ts`. |
| No late submissions | partly | **G4:** applyPlayerCommand accepts until deadlineAt + bidGraceMs (default 500ms, configurable to 5000ms), while clients show the earlier deadline. Strict “no late” is not implemented. |
| No premature reveals | met | legality only allows price.reveal after bids_revealed and results after total reveal; views gate price fields. |
| Server authority | met | engine chooses legal transitions/time/scoring; clients render complete snapshots. |

## 12. Product research and question bank

| Requirement | Verdict | Evidence |
| Real purchasable products, reputable US sellers | cannot verify | Bank/log name Target, Costco Same-Day, manufacturers and source URLs. No independent retailer/stock re-verification was performed; recorded research is provenance, not proof of current availability. |
| Mix: necessities, groceries, decorations, appliances, electronics, luxury, novelty, expensive objects | met | `content/bank.json` categories cover all requested groups, plus pet/personal care/party supplies. |
| At least 40 distinct verified products | cannot verify | Bank contains 46 distinct IDs, log has product-page observations; independent historical verification of all 46 is unavailable in this audit. Count met; verification claim not independently established. |
| Per-product ID/name/brand | met | `content/bank.json` products and shared productSchema. |
| Per-product model/SKU | partly | **G5:** bank model is null for `cascade-platinum-plus-fresh-19-count` and `shun-classic-chef-knife-8-in-ebony`; schema explicitly permits null. Other fields/source identify products, but required model/SKU is missing. |
| Per-product description/package size | met | Bank description/packageSize and productSchema. |
| Per-product integer-cent price | met | Bank priceCents integers; shared content schema and cents validation. |
| Per-product retailer/source URL/verification date | met | Bank retailer/sourceUrl/verifiedOn fields and research-log productId entries. Presence is verified, external truth is not. |
| Per-product image/category/difficulty | met | Bank image/category/difficulty fields; local JPG references and schema validation. |
| No fabricated prices, URLs or specs | cannot verify | Research log supplies claimed observations and exact URLs, but no captured source pages to independently substantiate every historic claim. No fabrication is alleged. |
| US displayed price before tax/shipping/coupons/conditional promotions | cannot verify | Research log/priceNote record regular prices and exclusions. Historical source observations cannot be independently reconstructed from code; no current-price substitution was made. |
| Membership prices identified | met | Bank membershipPricing=true for Costco Same-Day; ProductFeature/ProductGrid/ProductCard display membership label and retailer. |
| Prices frozen before event | met | engine createRoom clones resolved lineup; `server/src/http/content.ts` resolves bank; engine setup only edits lineup in lobby. |
| Host edits/replaces/reorders data before start | met | QuestionsPanel ProductEditor, swaps, move buttons; engine editLineup. JSON import covers full replacement including cart contents. |
| Host imports/exports question data | partly | **G6:** QuestionsPanel exports `api.getBank()`, but ProductEditor/lineup.move/swap change only room.lineup. Export does not include the host's room edits/order; no room-lineup export action or round-trip exists. Global bank import/export itself works. |
| Local images and fallback art | met | `content/images/`, `server/src/http/images.ts`, ProductImage error fallback and core CategoryIllustration. |
| No remote image dependency | met | ProductImage accepts only same-origin sources; HTTP serves local media. display.test.tsx asserts remote image fallback. |
| No answer leaks in player API/HTML/JS/image filenames/hidden UI | met | views public projections; `server/src/views/secrecy.test.ts`; `server/src/built-server.test.ts` assertNoBankData scans built chunks; HTTP app limits static root; bank filenames are product slugs, not prices. |

## 13. Visual design

| Requirement | Verdict | Evidence |
| Exact evergreen/red/gold/ivory/charcoal palette | met | `shared/src/constants.ts` PALETTE has all five required hex values; theme/core CSS uses them. |
| Marquee lights | met | `client/src/core/effects.tsx` Marquee; DisplayScreen RoundIntro/Finale uses it. |
| Gold-trimmed podiums | met | `client/src/core/components.tsx` Podium and core CSS; Winners renders prize steps. |
| Subtle snowfall | met | effects Snowfall and DisplayScreen count=20. |
| Ornaments | partly | **G12:** `client/src/core/effects.tsx` defines Ornament, but no production screen renders it; references outside the definition are documentation/tests. Artwork exists without appearing in the delivered presentation. |
| Wrapped presents | met | WrappedPresent used in lobby, preview and awards. |
| Festive borders | met | `client/src/core/core.css` panel/marquee borders and display stage trim. |
| Large illuminated price displays | met | PriceDisplay and display .tv-price-box/.tv-price-payoff styles. |
| Animated score counters | met | core useAnimatedNumber/ScoreCounter; DisplayScreen LeaderboardScore. |
| Confetti | met | core Confetti used on exact reveals and Winners. |
| Bold game-show titles/prices, clean body font | met | `client/src/core/theme.tsx` themeTokens: Bebas Neue and Inter; `client/src/styles.css` local font imports. |
| Cinematic TV and uncluttered phone | cannot verify | Separate display and phone components/layouts implement the intent, but no visual inspection occurred in this audit; “cinematic/uncluttered” cannot be proven from DOM assertions. |
| Reduced motion | met | theme useReducedMotion, ShowTheme data flag, effects and CSS reduced-motion handling. |
| Original art; no copied show graphics/branding | met | `client/src/core/art.tsx` SVG paths and local fallback illustrations are custom; no show-logo asset references found. Retailer product photos are distinct from show branding. |

## 14. Audio

| Requirement | Verdict | Evidence |
| Configurable introduction sound | met | `client/src/core/audio.ts` MOTIFS.intro and deriveSoundCues round/finale intro; host audio settings. |
| Player registration sound | met | MOTIFS.player_joined; deriveSoundCues detects new players. |
| Countdown sound | met | MOTIFS.countdown_tick; useDisplayAudio countdown handling. |
| Final five seconds sound | met | MOTIFS.final_five; `client/src/display/route.test.tsx` asserts shared-countdown cue. |
| Answer submission sound | met | MOTIFS.bid_locked; deriveSoundCues detects newly locked teams. |
| Correct-answer sound | met | MOTIFS.correct on qualifying/correct results when no exact supersedes. |
| Overbid sound | met | MOTIFS.overbid on all-over reveal or all-over results. Mixed outcomes prioritize a success cue; no per-team sound requirement inferred. |
| Price-reveal sound | met | MOTIFS.price_reveal detects new revealed items/total. |
| Exact-price jackpot sound | met | MOTIFS.exact_price_jackpot at exact results. |
| Leaderboard transition sound | met | MOTIFS.leaderboard on leaderboard/final standings. |
| Winner announcement sound | met | MOTIFS.winner on podium steps. |
| Original/licensed/public-domain audio | met | AudioEngine synthesizes original frequency motifs; no external recordings. |
| TV playback | met | `client/src/display/index.tsx` useDisplayAudio; host/phone do not instantiate TV sound playback. |
| Volume and mute | met | SettingsPanel audio controls; AudioEngine setVolume/setMuted. |
| Autoplay restrictions handled | met | DisplayScreen gesture button calls AudioEngine.unlock/resume; failures expose retry message; route.test.tsx. |

## 15. Architecture

| Requirement | Verdict | Evidence |
| Simple/self-contained/reliable design | met | `server/src/compose.ts` composes one process, SQLite, local assets; recovery and full-game integration tests exercise failure paths. Not a guarantee against every operational failure. |
| Suggested React/TS, Node/TS, sockets, Tailwind, SQLite, Vitest/Playwright, Docker/Compose | met | package.json dependencies, server/runtime, client sources, configs and Docker files implement this stack. Missing E2E cases judged separately. |
| Single deployable app; no microservices/external DB/paid services/complex cloud | met | Dockerfile runs one Node entry; compose contains one service and local volume. |
| `/`, `/host`, `/display/:roomCode`, `/play/:roomCode` | met | `client/src/router.tsx` and HTTP SPA fallback; built-server.test.ts requests all routes. |
| Typed GameRoom/GameSettings/Player/Team/Product/Round/Question/Bid/QuestionResult/ScoreEvent/GameSession concepts | met | `server/src/domain/room-state.ts` RoomState/PlayerState/TeamState/ActiveQuestion, shared settings/content/results/views/protocol and core RoleSession cover these concepts with alternative type names. Exact spelling is not treated as required API. |
| Integer-cent money | met | `shared/src/money.ts` and content/commands schemas; scoring sums integer products. |
| Questions and answers server-side | met | `server/src/http/content.ts`, room frozen lineup; restricted client imports and built-server secrecy test. |
| Architectural decisions documented | not met | **G1:** no root README or docs directory in audited base. `client/src/core/README.md` only documents shared UI/session infrastructure; no whole-system architecture/decision guide. |

## 16. Real-time

| Requirement | Verdict | Evidence |
| Join/leave events | met | engine registerPlayer/removePlayer emit player.joined/player.left; gateway state and notices. Socket disconnection also updates presence snapshots. |
| Team update events | met | roster createTeam/movePlayer/rename emit team.updated. |
| Captain-change events | met | roster setCaptain and auto-promotion emit captain.changed. |
| Registration status events | met | engine registration.set emits registration.opened/locked. |
| Game-start events | met | flow game.start emits game.started. |
| Round-start events | met | flow round transition emits round.started. |
| Question presentation events | met | flow question.present/presentNext emit question.presented. |
| Countdown synchronization | met | gateway time:sync; complete timer in state; core ServerClock. |
| Suggestion events | met | applyPlayerCommand emits team-audience suggestion.received. |
| Official bid and locking events | met | bid.submit locks value and emits bid.locked; one event covers both. |
| Price reveal events | met | flow price.reveal/revealNext emit price.revealed. |
| Score update events | met | flow scoreQuestion emits scores.updated. |
| Leaderboard update events | met | flow leaderboard.show emits leaderboard.shown; score changes also broadcast new leaderboard in state. |
| Game-completion events | met | flow game.end emits game.completed. |
| Authoritative deadlines | met | engine compares context.now against deadline; room manager schedules expiry. |
| At least 30 connections | met | roster-auth.test.ts creates 30 simultaneous peers and asserts roster reaches all within one second. Test evidence read, not re-run. |
| Complete role-specific join/reconnect snapshot | met | gateway sendState/rooms.project; views build full projections; recovery integration test checks restored player. |
| Flaky Wi-Fi, refresh, lock-screen, disconnect recovery | met | RoleSession reconnects on visibility/pageshow and socket recovery, retaining credentials and stale view while controls are unavailable; core/session and player/session tests. Real-device resilience is unverified in §21. |
| Idempotent bids/scoring | met | engine transact command receipts and locked-bid comparison; idempotency.test.ts. |
| Persist state/bids/score history across restart | met | `server/src/persistence/index.ts` saveRoom transaction; rooms commit saves before publish; integration recovery test restarts with credentials and paused timer. |

## 17. Security and integrity

| Requirement | Verdict | Evidence |
| Private host credential | met | `server/src/http/auth.ts` createHostAuth uses password login and random 32-byte host token, storing hash. |
| Room code not admin credential | met | gateway authenticate requires hostToken; roster-auth.test.ts explicitly rejects room code as token. |
| Authorization on every privileged action | met | HTTP host middleware and socket role checks; roster-auth.test.ts iterates every host command schema option and protected route. |
| Captain-only official bids | met | applyPlayerCommand compares captainId to authenticated playerId. |
| Cannot submit for another team | met | applyPlayerCommand derives team from player; strict schema rejects injected teamId/playerId; integration assertions. |
| Validate inputs | met | shared zod schemas at REST/socket edges and engine legality; uploaded images validated in HTTP image/content modules. |
| Sanitize names | met | `shared/src/identity.ts` sanitiseName and engine uniqueName; integration test strips angle/control characters and collapses spaces. |
| Rate-limit registration | met | HTTP app JOIN_LIMIT=120 per minute/IP, enough for 22 phones. |
| Rate-limit game events | met | gateway COMMAND_BURST=40 and COMMANDS_PER_SECOND=20 per socket. |
| No late bids | partly | **G4:** engine accepts default 500ms beyond displayed deadline, up to configured 5000ms; hard server cutoff is enforced only after grace. |
| No duplicate awards | met | flow scoring ledger/result guards and command receipts; awards are pure derivations, not score mutations. |
| Never send unrevealed prices to unauthorized clients | met | explicit view projections plus secrecy tests and built client bank-data scan. |
| Suggestions private | met | ownTeam is player/team scoped; gateway receives filters team notices. |
| Other-team bids hidden until bidding closes | met | publicActive withholds answers through closed; only bids_revealed exposes them, which is stricter than requested. |
| No personal data beyond display name | met | No contact/profile fields in join models; random device/session identifiers support recovery, not third-party identity. |
| No accounts or third-party authentication | met | join name/deviceId and local tokens; no OAuth/account provider dependencies. |
| Separate host/TV/player response models | met | `shared/src/views.ts` HostView/DisplayView/PlayerView; createViews project methods. |

## 18. Error handling and host recovery

| Requirement | Verdict | Evidence |
| Captain disconnect recovery | met | host roster captain.set; teammate captain.claim checks presence; integration recovery test reassigns during question. |
| Refresh recovery | met | storage/session hooks reuse player token; player/session tests. |
| Team misses deadline recovery | met | flow bidding.reopen retains prior locks; PlayPanel provides reopen; phone missing-bid message advises host help. |
| Every team overbids recovery | met | rebid.start clears bids/suggestions with full timer; lifecycle and full-game tests. Its optional use is gap G2, not absence of recovery capability. |
| Incorrect product information recovery | met | pre-game editLineup; midgame RecoveryPanel invalidates and replaces with matching backup or skips. |
| Frozen TV recovery | partly | **G7:** RecoveryPanel display.reload sends a transient notice and display hook reloads on receipt. A disconnected/frozen event loop cannot receive it, and missed notices are not replayed. No independent recovery/manual reload instructions supplied. |
| Accidental host navigation recovery | met | `client/src/host/index.tsx` restores stored credentials/room; RoleSession gets full state on reconnect. |
| Server restart recovery | met | room restore pauses running countdown; SQLite credentials/receipts retained; recovery.test.ts restart case. |
| Temporary network interruption recovery | met | RoleSession reconnect/backoff and resend with same commandId after state; connection banners keep current scene. |
| Host pause | met | flow timer.pause and PlayPanel control. |
| Host transfers captaincy | met | RosterPanel and setCaptain. |
| Host extends timer | met | flow timer.extend handles running and paused clocks. |
| Host reopens before answer reveal | met | legalHostType only permits bidding.reopen from closed. |
| Host invalidates question | met | flow invalidate voids score events, records history and supports backup replacement. |
| Host resumes | met | flow timer.resume creates new server deadline from remainingMs. |
| No double points on retry | met | transact receipts persist; recovery integration test retries after restart without duplicate score. |

## 19. Deployment

| Requirement | Verdict | Evidence |
| Laptop hosts server/database on local Wi-Fi | met | config defaults local DATA_DIR, HOST=0.0.0.0; scripts/start-party.mjs launches single server; SQLite in local data directory. |
| Reachable bind interface | met | `server/src/config.ts` HOST defaults 0.0.0.0; server entry listens using config.host. |
| LAN QR, not localhost | met | createHostAuth.network detects non-internal IPv4 and replaces loopback URLs when LAN exists; buildPlayerPageUrl used by views. |
| Host-configurable public join URL | met | SettingsPanel NetworkSettings sends settings.publicBaseUrl; auth.network prioritizes it. |
| Local image/audio assets | met | Local media directory; AudioEngine synthesizes motifs without downloads. |
| No internet needed during play | met | HTTP serves built client, fonts/media locally; socket server and SQLite local. Dependency install/build still require preparation. |
| Firewall and Wi-Fi isolation documented | not met | **G1:** no root README/docs at base; scripts cannot explain router guest isolation/firewall diagnosis to the host. |
| Public hosting: HTTPS/WebSockets, no port forwarding | partly | **G8:** Dockerfile, PUBLIC_URL and Socket.IO support proxy hosting, but no TLS/proxy configuration, hosting guide or verified deployment exists in base. Docker alone does not supply HTTPS. |
| Straightforward instructions for both deployment options | not met | **G1/G8:** scripts and Docker configs exist; root setup/deployment documentation absent. |

## 20. End of game

| Requirement | Verdict | Evidence |
| Dramatic winner sequence | met | flow final.next steps intro→third→second→first→awards→standings; DisplayScreen Finale and audio motifs. Phone spoiler risk below. |
| Final rankings | met | DisplayScreen final Standings and createScoring.rankLeaderboard. |
| Winning team and members | met | Winners WinnerCard resolves member names and team. |
| Total points | met | WinnerCard passes leaderboard totalPoints into Podium. |
| Animated podium | met | Winners and `client/src/display/winners.css` step/card entrance styles. |
| Confetti | met | Winners renders Confetti per place/page. |
| Game statistics | met | `server/src/awards/index.ts` computeGameStats; DisplayScreen Stats shows questions/bids/exacts/overbids/accuracy/highlights. |
| Humorous awards never affect scoring | met | computeAwards returns derived Award[]; no ledger mutations. |
| Biggest Spender: cumulative overbid | met | computeAwards team.spending += bid - actual for overbids. |
| Christmas Bargain Hunter: most qualifying bids | met | computeAwards increments qualifying for non-over price bids. |
| Pricing Psychic: most exact guesses | partly | **G9:** computeAwards uses exact counts if any exist, otherwise awards minimum relative error. Owner did not authorize that substitute criterion. |
| Naughty List: most overbids | met | computeAwards increments over per overbid and selects maximum. |
| Comeback Claus: largest leaderboard-position improvement | met | computeAwards gain is maximum historical rank minus final rank, omitting zero improvement. |
| Export CSV or JSON | met | HTTP export routes, exportCsv, RecoveryPanel download actions; `server/src/http/exports.test.ts`. |

## 21. Testing and acceptance

| Requirement | Verdict | Evidence |
| Automated unit tests | met | `server/src/scoring/index.test.ts`, engine/awards tests, core component tests with concrete assertions. Not run here. |
| Automated integration tests | met | `server/src/integration/{game,recovery,roster-auth}.test.ts` real HTTP/sockets and persistence. Not run here. |
| Automated end-to-end browser tests | not met | **G10:** playwright.config.ts points to `./e2e`, but no e2e files exist in this base. DOM-rendering and socket integration tests are not browser E2E tests. |
| 22 simulated players into six teams | met | simulator/game.test.ts asserts 22 and `[4,4,4,4,3,3]`; runDemo uses PlayerFleet public protocol. |
| Correct QR join destination | met | display.test.tsx “shows the canonical QR, textual address…”; effects QRCode encodes view.joinUrl; roster-auth integration asserts actual join URL. |
| Membership updates across three interfaces | met | roster-auth.test.ts compares all live peer teams/players after mutations; surfaces render those snapshots. |
| Capacity enforced | met | roster-auth.test.ts rejects player and host moves into full team and seventh-team creation. |
| Only captains submit | met | roster-auth.test.ts asserts NOT_CAPTAIN and rejects spoofed identity fields. |
| No inspecting unrevealed prices in client responses | met | integration assertWireSecrecy and views/secrecy.test.ts scan role payloads; built-server.test.ts checks bundle artifacts. |
| All four rounds function | met | integration/game.test.ts drives all 15 questions; simulator/game.test.ts asserts four question types. |
| Exact scoring correct | met | scoreClosest ternary and scoring/index.test.ts standard/showcase cases. |
| Identical bids tie | met | scoring/index.test.ts competition ranking assertions; scoring/generative.test.ts properties. |
| Overbids zero | met | scoreClosest and scoring tests. |
| All-overbid rebidding works | met | integration/game.test.ts and simulator/game.test.ts explicitly execute rebid. Optional bypass remains G2. |
| Higher/lower scoring correct | met | scoreHigherLower and scoring tests. |
| Cart totals accurate | met | totalPrice sum(priceCents×quantity), scoring tests and integration game. |
| Showcase scoring correct | met | flow selects showcase rules; integration/game.test.ts and scoring tests. |
| Duplicate submissions do not duplicate scores | met | engine/idempotency.test.ts, integration recovery restart/receipt assertions. |
| Late submissions rejected | partly | **G4:** recovery.test.ts checks rejection after deadline plus grace, not strict displayed-deadline rejection. Test matches implementation rather than owner's literal rule. |
| Disconnected players reconnect | met | integration/recovery.test.ts full-player message and restart cases; core session tests. |
| Captaincy reassignment | met | recovery.test.ts reassignment mid-question and engine roster tests. |
| Host timer controls | met | recovery.test.ts broadcasts pause/resume/extension deadlines and rejects paused bids. |
| Supported restart preserves state | met | recovery.test.ts restarts mid-bidding, checks same credentials/paused countdown/receipts, completes game. |
| Final rankings and tiebreakers correct | partly | **G3:** scoring/leaderboard.test.ts and endgame.test.ts verify mechanics, but acceptance permits unresolved winning ties and finite exhaustion. Original mandatory resolution is not enforced. |
| TV works at 1080p and 4K | cannot verify | Responsive CSS and DOM catalogue tests exist; no retained real-browser viewport/layout suite in this base and none run here. Earlier fleet claims are not independent evidence. |
| iOS Safari controllers work | cannot verify | mobile-webkit project configured, no E2E files; no actual iPhone/keyboard/rotation test run. |
| Android Chrome controllers work | cannot verify | mobile-chromium project configured, no E2E files; no actual Android/keyboard/rotation test run. |
| Host controls inaccessible with player credential | met | roster-auth.test.ts iterates all host command types and protected HTTP routes using player/no/code credentials. |
| Complete simulated game registration→winner announcement | met | simulator/game.test.ts runDemo asserts ended/final standings, all 15 questions, six teams and >1000 secret-free snapshots. No fresh run in this audit. |
| Demo/simulator for rehearsal | met | `simulator/cli.ts`, demo.ts, players.ts; server bots controller and host bot controls; package.json simulate. |

## 22. Deliverables

| Requirement | Verdict | Evidence |
| Complete source | met | client/server/shared/content/simulator/scripts source and package-lock.json are present. |
| Working frontend/backend implementation | met | `server/src/compose.ts` wires implementations; router loads four real screens; built-server.test.ts builds and exercises production entry. Source/test evidence, not a fresh runtime certification. |
| Verified product/question bank | cannot verify | Bank and research log delivered; independent historical retailer verification remains unavailable as in §12. |
| Christmas visual assets | met | core art/effects, fallback SVGs, display/phone/host styles. |
| Audio assets and controls | met | AudioEngine MOTIFS are synthesized sound assets; SettingsPanel volume/mute and TV unlock. No prerecorded files required. |
| Host console | met | `client/src/host/index.tsx`/HostScreen with roster/play/settings/questions/recovery panels. |
| TV display | met | `client/src/display/index.tsx`/DisplayScreen and Winners. |
| Mobile controller | met | `client/src/player/index.tsx`/PlayerScreen and BidControls. |
| Automated tests delivered | partly | **G10:** numerous unit/integration suites present; promised browser end-to-end suite absent. |
| Docker configuration | met | Dockerfile multi-stage build and docker-compose.yml single party service/data volume. |
| Environment template | met | `.env.example` has PORT/HOST/PUBLIC_URL/HOST_PASSWORD/DATA_DIR. Its “when host auth is implemented” comment is stale; implementation exists. |
| Setup/deployment documentation | not met | **G1/G8:** root README/docs absent; scripts/configs are not a complete setup/hosting guide. |
| Host instruction manual | not met | **G1:** no host runbook or event pacing/recovery manual. In-app button descriptions cover only individual actions. |
| Architecture documentation | not met | **G1:** only focused core/content READMEs, no application architecture document. |
| Demo game and simulated player mode | met | simulator/demo.ts runDemo and server/src/bots/index.ts controller; host and CLI entry paths. |
| README: exact dependency-install command | not met | **G1:** README.md missing; npm ci appears in Dockerfile, not the requested README. |
| README: exact database-init command | not met | **G1:** README.md missing; package script db:init exists and db-init.ts initializes schema. |
| README: exact application-run commands | not met | **G1:** README.md missing; build/start/dev scripts exist. |
| README: exact test commands | not met | **G1:** README.md missing; package scripts exist but do not replace instructions. |
| README: exact deployment commands | not met | **G1/G8:** README.md missing and public TLS/proxy walkthrough absent. |
| No core functionality left as placeholder/TODO | met | compose connects real modules, db-init is real, simulator CLI exists. Legacy ModuleNotImplementedError helper and fallback wording remain but no normal core path relies on a stub; do not mistake stale scaffolding for missing game functionality. |
| Important assumptions/deviations recorded | partly | **G11:** content/README.md records regular-price and Costco Same-Day exceptions, but no owner-facing app document records optional rebids/shared winners, grace window, or alternative Psychic criterion. Fleet spec is outside deliverable tree. |

## Gaps

Ordered by likely impact at the party, not by implementation order. Sizes are estimates: **S** = a localized change/document section plus focused verification; **M** = coordinated behavior/UI/tests or substantial guide; **L** = multi-surface browser coverage and device validation. Repeated section rows intentionally map to one fix, not duplicate defects.

1. **G1 — No host/setup/runbook documentation (not met: §§15, 19, 22).** The host receives code and scripts without the requested install, database initialization, run, test, event-pacing, recovery, firewall or Wi-Fi-isolation instructions. Guests on an isolated network can be stuck at the QR with no troubleshooting path; nobody has a 45–60-minute run-of-show guide. Fix belongs in `README.md`, `docs/host-guide.md`, `docs/deployment.md`, `docs/architecture.md` (new paths). **M.** Architecture documentation is lower-night-impact but part of this same absent deliverable. Re-audit after the independent docs slice merges.
2. **G3 — Finale can leave the winning tie unresolved (partly: §§10, 21).** Host can click through to shared first place and the TV says multiple teams share one physical prize. Another tiebreak is available only while unused bank questions remain; exhaustion yields an error rather than a decisive winner. `server/src/engine/legality.ts` final.start and `server/src/engine/flow.ts` tiebreak selection allow this; `client/src/host/play.tsx` explicitly advertises shared places. Fix engine/host gating and define an owner-approved exhaustion policy; add endgame tests. **M.** At minimum enforce the owner's first-place rule; extending enforcement to all three physical prizes is sensible but exceeds that sentence of the original brief.
3. **G2 — Promised all-overbid second chance is optional (partly: §§6, 7, 9).** Everyone overbids once and the host can reveal/score zero without the promised rebid. TV even says “bid again” while host permits skipping it. Fix `server/src/engine/legality.ts` price.reveal guard and `client/src/host/play.tsx` flow priority/copy; assert first-attempt all-over cannot bypass rebid. **S–M.** Applies equally to single, cart and showcase.
4. **G10 — Browser end-to-end acceptance suite absent (not met §21; partly §22).** The party's actual browser workflows, 1080p/4K geometry and mobile engines have no checked-in E2E acceptance protection in this base. DOM tests do not exercise browser layout or a real cross-screen journey. Fix `e2e/**` and `playwright.config.ts`; run real-device rehearsal for the claims emulation cannot establish. **L.** Not a claim that the UI currently fails; a missing required deliverable and evidence gap.
5. **G7 — “Reload TV” cannot recover a truly frozen/disconnected tab (partly §18).** Host presses recovery, but a wedged event loop cannot consume the notice and a disconnected TV misses it. Fix belongs in `docs/host-guide.md` with an explicit physical reload/reopen fallback; optionally add a persisted reload generation in `server/src/runtime/rooms.ts`, views and `client/src/display/index.tsx` for missed notices after reconnect. **S** for an honest manual recovery procedure, **M** for durable reconnect recovery; no web command can unfreeze a hung browser process.
6. **G6 — Export bank loses room edits/reordering (partly §12).** Host edits a price or swaps/reorders questions, exports “question-bank.json,” then imports/reloads expecting that edited lineup; export actually reads the unchanged global bank. Fix `client/src/host/questions.tsx` export choice/copy plus a round-trippable room-lineup conversion/endpoint in `server/src/http/content.ts` or app.ts; include import/export regression coverage. **M.** Current data is preserved inside the room; this is an export/workflow mismatch, not spontaneous loss during a game.
7. **G4 — Bids accepted after visible zero (partly §§11, 17, 21).** One captain can be accepted 500ms after the displayed deadline (up to five seconds if configured) while another sees “Time’s up.” Code deliberately adds grace; the owner's strict no-late-bid rule does not. Fix `shared/src/settings.ts`, `server/src/engine/index.ts`, `server/src/runtime/rooms.ts` and countdown copy/tests to use one agreed cutoff, or explicitly obtain an owner-approved grace rule. **S–M.** Fairness deviation, not unlimited late bidding.
8. **G8 — Public-hosting fallback incomplete (partly §19; not met instruction rows §§19/22).** If LAN setup fails, Docker/PUBLIC_URL do not give the host a working HTTPS site with WebSocket proxying and no home port forwarding. Fix public deployment instructions in `docs/deployment.md`/README and supply/validate the chosen proxy or managed-host recipe. **M.** Lower priority because local Wi-Fi is the chosen deployment; no cloud infrastructure project is implied.
9. **G9 — Pricing Psychic changes meaning when nobody is exact (partly §20).** A team with zero exact guesses receives “Pricing Psychic” based on relative error. Fix `server/src/awards/index.ts` computeAwards and awards tests to omit or explicitly tie/label the zero-exact case according to the owner; adjust display copy if using a separately named consolation award. **S.** Does not change scores.
10. **G5 — Two model/SKU fields missing (partly §12).** Host cannot identify Cascade Platinum Plus Fresh 19-count and Shun Classic 8-inch Ebony by the required model/SKU field during a product dispute, though source/name/size remain. Research and fill `content/bank.json` plus provenance in `content/research-log.json`; tighten validation only if all product types support meaningful identifiers. **S** research/content change; do not invent identifiers.
11. **G11 — Behavioral deviations not recorded in delivered docs (partly §22).** Host discovers shared winners, optional rebids, late grace and a substitute award rule during rehearsal or the party. Fix the behavior where required and record remaining accepted assumptions in `README.md`/`docs/host-guide.md`; content-specific exceptions are already documented. **S** after decisions. This is distinct from implementing those rules.

12. **G12 — Ornament decoration is unused (partly §13).** The festive screens have snowfall and presents, but the requested decorative ornaments never appear. `client/src/core/effects.tsx` exports Ornament without a production call site. Integrate it into an appropriate screen such as `client/src/display/screen.tsx`, respecting the existing layout and reduced-motion behavior. **S.** Cosmetic and lowest party impact; the broader Christmas theme is already implemented.

## Risks the brief did not anticipate

- **Phones spoil the host's finale sequence.** `client/src/player/screen.tsx` Finale immediately shows final placing, prize, all own-team awards and Standings whenever phase is final; it does not gate those by `view.final.step`. `server/src/views/index.ts` base sends the complete awards/stats for every final step. During the TV's “And the winners are…” intro, guests can read and call out the winners/awards. Rankings were already generally public, so this is a suspense risk rather than an unrevealed-price breach. Gate the phone's ceremonial content if suspense matters.
- **Restart restores time from the last save, not the crash instant.** `server/src/engine/index.ts` room.restored computes remainingMs from deadlineAt minus lastSavedAt. With no recent mutation, a nearly elapsed clock can return with much of its original duration. This is intentional, deterministic recovery, not data loss; the host needs to know to resume deliberately and explain the extra time.
- **Reset does not mean fresh questions or fresh receipt budget.** `server/src/engine/flow.ts` reset clears scores/history but reuses the room lineup; players already know revealed prices. `server/src/engine/index.ts` retains receipts with a 32,768 cap. Normal party volume is far below that limit, but long repeated demos in the same room can eventually refuse new changes. Use a new room and a genuinely fresh bank for a new competitive game; keep rehearsals separate.
- **A LAN address can be real but wrong for guests.** `server/src/http/auth.ts` network picks the first non-internal IPv4, including VPN/virtual interfaces; there is no reachability probe from a phone. NetworkSettings can override it and Compose correctly demands PUBLIC_URL. Rehearse a physical phone scan on the actual party Wi-Fi, especially with VPNs/Docker Desktop. This is residual configuration risk, not a claim localhost is hard-coded.
- **Frozen-price/channel disputes.** `content/README.md` and research-log.json disclose regular rather than sale prices and Costco Same-Day rather than warehouse shelf prices, observed without a ZIP. Guests comparing a shelf memory, current sale or different locality will disagree. Retailer/membership labels and regular-price copy help; host should announce the channel and freeze policy. Historical source truth and 45–60-minute pacing remain unverified, not falsely certified as met.
- **Physical browser and display uncertainties remain.** No independent iOS/Android, real TV viewing-distance, 1080p/4K layout or audio-volume rehearsal occurred in this audit. Those `cannot verify` rows are explicit release evidence still needed, not bugs invented from absent tests.

No product code was changed. Every fix above belongs outside this audit slice and is a recommendation for the supervisor, not an edit made here.
