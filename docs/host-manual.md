# Host manual

Keep the private host console on the laptop and the TV page on an **extended** display. The console contains answers. Guests need only a browser, the Wi-Fi and the six-character room code; there is no app or account.

## Before the party

- [ ] Plug the laptop into power. Disable sleep for the evening and leave its lid open. Keep the server terminal open.
- [ ] Put the laptop and a real guest phone on the same home Wi-Fi. Avoid isolated guest networks and disconnect VPNs. Accept the firewall prompt allowing Node (or Docker Desktop) to receive connections.
- [ ] Follow the [README quick start](../README.md). Save the host password privately. Open the printed host address and **Sign in**.
- [ ] Choose **New room**, then **TV ↗**. Move the TV window to the extended display; do not mirror the host console. On the TV choose **Enable sound**, then **Fullscreen**. Move the pointer to show controls again. Check the TV's volume/output and the room's **Settings → TV sound**; choose **Save** after changes.
- [ ] Before guests arrive, scan the TV QR with one real phone on the party Wi-Fi and complete a join. A VPN or Docker can make the detected address wrong. If it is wrong, choose **Settings → Detected LAN addresses**, select the laptop's Wi-Fi address and choose **Apply**. **Public base address** accepts a manually entered origin. Scan again to test the **Guest link** from the phone.
- [ ] In a rehearsal room, choose **Roster → Add simulated players** with **Simulated player count** set to 22. Confirm six teams form. Run all four rounds, including each showcase presentation and price reveal, one pause/resume, a reopened deadline, and the finale. Test TV sound and a real phone's submission. The [CLI demo](../README.md#rehearsal) can also drive a complete game automatically.
- [ ] In **Settings**, check team capacity, scoring, timers and all three prize names. Default prizes are Snoopy Christmas Blanket, Ugly Sweater Hot Chocolate Set and Christmas Mug. Teams/capacity/scoring lock when the show starts; timers, prizes, sound and the join address remain editable.
- [ ] Re-check any prices you care about in **Questions**, by opening a row and choosing **Source**. Confirm the exact package/model and retailer. **Edit → Save product** changes this room only. See the [content guide](content.md). Do research before guests can see the screen.
- [ ] Make a [database backup](../README.md#backup-and-restore). Use **Recovery → Export results as JSON** or **Export results as CSV** if you want rehearsal results too.
- [ ] Use **Rooms → New room** for the real party. A new room takes the saved bank, not your rehearsal room's edits: repeat required room edits or import an updated bank first. Test its QR, settings and TV sound again.

## Pick questions

Open **Questions** in the lobby. Choose a round or search for any product, including ones inside carts, showcases and backups. Open a row for prices, sources, specs, edits and swaps. On a phone, open the row to reveal the move arrows.

The shipped bank has 100 products across 50 questions. Each game starts with 17 questions in play, 28 backups and five tiebreakers. For a repeat group, check the lineup against your previous game before starting. A random draw can repeat earlier questions.

| Button | Result |
| --- | --- |
| Shuffle | Reorders the selected group. |
| Shuffle all | Reorders the same questions within each round and shuffles the tiebreakers. |
| Draw | Picks fresh questions for one round using its matching backups. |
| New lineup | Draws from the room’s question pool for all four rounds and shuffles the tiebreakers. |
| Undo | Restores the previous order and selection after a shuffle or draw. |

Changes apply immediately to this room. Undo is available in the same panel until you change the order again or leave the panel. Starting the game locks the lineup. To reuse a lineup, choose **Bank → Export lineup**. See [the content guide](content.md) for imports and resets.

## TV sound

Choose **Enable sound** on the TV after opening or refreshing it. In **Host → Settings → TV sound**, set **Music** to **25%** and leave **Voice** at **100%**. Choose **Save**. You can change levels mid-round and the room remembers them after a reload.

| Slider | What changes |
| --- | --- |
| Master | The entire mix |
| Music | The Christmas medley, which also dips under the announcer |
| Voice | Product introductions, instructions, prices, team names and podium calls |
| Effects | Joins, ticks, bid locks, chimes and fanfares |

Tap a speaker icon to mute that row and **Save**. Unmuting restores its level. For a human emcee, mute **Voice**. To hear the announcer alone, mute **Music** and **Effects**.

**Reveal the price** announces the retail total. **Show the points** announces the winning team and its bid, or the correct higher/lower choice. You can open standings while the winner speaks. Starting another question clears the call. At the podium, the announcer reads the champions' score.

Use spaces in unusual names to help pronunciation. For custom names and exact winning bids, set up the [local AI voice](architecture.md#tv-announcer). Without it, some calls use shorter recordings or an enhanced voice installed on the TV device.

## Tell guests the rules

“Guess the **regular retail price** in US dollars for the package and quantity shown. Leave out sales, coupons, tax, shipping and delivery fees. Use the listed retailer. For Costco, use **Costco Same-Day** prices. For cars, use the US starting MSRP for the model year and trim shown, before destination fees or options.”

Use these one-sentence answers when guests challenge the pricing:

| Guest question | Host answer |
| --- | --- |
| “It is on sale; can we use that price?” | We use the recorded regular price, excluding temporary sales, coupons, subscriptions, card discounts and conditional multi-buy offers. |
| “Does ‘New lower price’ count as a sale?” | The bank treats an explicitly permanent “New lower price” as the current regular price, with the decision recorded in the product notes. |
| “Do we add tax, shipping or delivery fees?” | No: all answers are US-dollar item prices before those charges. |
| “Is that per item or for the whole pack?” | Use the exact package shown, multiplied by its displayed quantity; a cart or showcase bid covers the combined total. |
| “I found a cheaper brand, size or retailer.” | We use the exact listed product, variant, package and retailer, so a different offer is not the answer. |
| “Costco is cheaper in my warehouse.” | Both Costco carts use recorded Costco Same-Day membership prices, which can differ from warehouse prices and vary by location. |
| “The source price has changed since you checked.” | We use the room's recorded prices consistently; if the host finds a mistake during play, the current question can be invalidated for everyone. |
| “Is the higher/lower amount a real retailer price?” | It is a game prompt to compare with the product's recorded price, not a claim that the retailer charges that amount. |

Only the captain's answer counts. Teammates choose **Send**, visible only to their team. Captains enter the amount (or **↑ Higher** / **↓ Lower**), choose **Review**, then **Yes, lock in**. Wait for **Locked in**; a suggestion or an unconfirmed tap is not an official bid. An answer locks immediately and needs host help to change.

For single products, carts and the showcase, closest **without going over** wins. Defaults are 100/60/30 points for the closest three places, or 200 for an exact bid instead of placement points. Showcase awards are 300/180/90, or 600 exact. Higher/lower earns 50 for a correct choice. Missing and over bids earn zero. Equal bids share a rank; the next rank skips the tied places (1, 1, 3, for example). A prize tiebreak uses **absolute distance**: over is allowed and points do not change.

## Run the show

Use **Show**. The large button is the next suggested action; **Other show controls** contains alternatives. Only currently legal controls appear, and they disable while a request is pending or the connection is down. A successful action is reflected by the server's new screen state.

**You decide when to advance.** The server closes bidding when the countdown expires; it does not advance to reveals, score points, start a rebid, choose a tiebreak or finish the show on its own. Having all bids locked does not close the timer. TV animations and automatic award-card changes do not advance game stages.

| Step and host control | What the TV shows | What phones show / what to do |
| --- | --- | --- |
| Lobby: **New room**; optionally **Roster → Lock registration** or **Reopen registration** | Welcome, QR, room code, teams, members and prizes | Guests enter a display name and choose **Let’s play**, then create or join a team. The team creator becomes captain. Names must be unique in the room. Players can change teams while the lobby is open. |
| **Start the show** | First round introduction and rules | Round introduction. Registration locks automatically. At least two teams must have players; empty teams are dropped. Check nobody is waiting without a team. |
| **Get the first question ready** | “Up next…”; no product or answer | A waiting preview. Only you see the next product and price. |
| **Show the product** | Product, retailer, package/specifications; cart items appear together | Product information; no bidding yet. Read the package and pricing rule aloud. Higher/lower also shows a proposed price. |
| Showcase only: **Show the next item**, repeated, then **Show the whole showcase** | The next featured item, then the whole package | Product information. All showcase items must be presented before bidding opens. One bid covers the whole package. |
| **Open bidding** | Countdown and which teams have locked; values remain hidden | Team suggestions and captain controls. Default timers: single 30s, cart 45s, higher/lower 15s, showcase 90s, tiebreak 20s. |
| During bidding: **Pause**, **Resume** (or **Resume bidding**), **+15s** by default | Timer pauses/resumes/extends | Submission is disabled while paused. The extension label follows the configured duration. Your host bid monitor shows official values and offline captains, never suggestions. |
| Wait for expiry, or **Close** / **Close bidding** | Bids closed; which teams locked | Locked answer or a missed-deadline message. The server accepts bids for a default 500ms grace after the displayed zero to absorb network latency; set **Settings → Timers → Late tap allowance · milliseconds** to 0 and save for a strict deadline. Do not promise a late bid will arrive in time. |
| Optional recovery: **Reopen bidding · 15s** by default | A short new countdown | Existing locked bids remain. Unlocked teams may submit. Available only before revealing bids. |
| **Reveal the bids** | Everyone's submitted values; an all-over notice if applicable | All team answers become public. The actual price stays hidden. |
| Optional all-over: **Give everyone another bid** | A second attempt and fresh timer | All previous bids/suggestions clear. Offered only on the first all-over attempt of a single/cart/showcase question; you may decline. It can also be chosen before revealing bids. |
| **Reveal the price** | Single/higher-lower/tiebreak price immediately; a multi-item reveal starts with no item prices yet | The same reveal state. No points have been awarded yet. |
| Cart/showcase: **Reveal the next price**, repeated, then **Reveal the total** | Each item subtotal, then total | Only revealed prices are available. Continue until the total is shown. |
| **Show the points** | Per-team outcome and awarded points | Own result and standings. This is when the question is scored. It cannot be scored twice. Tiebreak results order teams without adding points. |
| **Show the standings** (optional) | Overall leaderboard | Leaderboard. You can also continue straight from results. |
| **Get the next question ready** | Next preview, or next round introduction | Wait for the next product. At a round boundary choose **Get the first question ready** again. |

The 17 questions span four rounds. **Come On Down!** has five single products, **Santa's Shopping Cart** has five carts, **Naughty or Pricey** has six higher/lower questions, and **Christmas Showcase Showdown** has one showcase.

After the last question, inspect prize ties. **Run tiebreaker for 1st**, **Run tiebreaker for 2nd**, or **Run tiebreaker for 3rd** appears when relevant. Only tied teams can bid on that mystery product. Present, bid, reveal and score it with the same controls. Missing bids rank last. Repeat if still tied and a spare remains (the shipped bank has five). You can also start the finale with shared places; you must decide how to distribute the physical prizes. Later score adjustments or invalidations clear tiebreak results.

Choose **Start the finale**, then **Celebrate 3rd place**, **Celebrate 2nd place**, **Celebrate 1st place**, **Show the party awards**, and **Show the final standings**. Missing ranks are skipped. The TV steps through the podium with members, scores and prizes, then advances through the award cards locally. Phones show their final placement, prize and awards immediately on entering the finale, so ask guests to watch the TV if you want the staged reveal. Choose **End the game** and confirm when finished. Export results before resetting or shutting down.

## When something goes wrong

Keep this compact rescue table beside the console. Explain discretionary decisions before resuming. The recovery details below cover the longer procedures.

| Problem | What the game does | What you do |
| --- | --- | --- |
| Guest cannot join | Rejects bad codes/names, locked registration and full teams | Check code/name; **Roster → Reopen registration**. Find a free seat or **Move player**. |
| Page will not load | Cannot bypass network isolation | Same Wi-Fi; disable client isolation/VPN; allow firewall access. Use laptop LAN IP/port, never phone localhost. Correct **Settings → Public base address → Apply**. |
| Captain's phone dies | Saves team/bid; no automatic promotion on disconnect | **Pause**; **Roster → Manage → Make captain** on a teammate. Or teammate chooses **Take over as captain**. Replacement phone: **Get rejoin link**. Resume. |
| Team missed deadline | Missing bid = zero | Before revealing bids, optionally **Reopen bidding · 15s**; locked bids stay. After reveal, accept the result or invalidate for everyone. |
| Everyone overbid | Offers one rebid; never starts it | **Give everyone another bid**, or continue. Only single/cart/showcase, before price reveal. Second all-over = zero. |
| Wrong price/product | Uses recorded prices | Lobby: **Edit → Save product**. During play: **Recovery → Invalidate and use backup** or **Invalidate without replacement**. Confirm; awarded points are voided. |
| Fat-fingered bid | Locks official answers | During bidding: **Pause → Unlock** that team **→ Resume**. If closed, reopen first. After bids are revealed, consider invalidation. |
| TV froze | Reconnect restores current view; reloading the display loses no game state | Press **Recovery → Reload the TV**; if the screen does not react, refresh the TV's browser tab or reopen its display link with **TV ↗**. Nothing is lost. Restore **Enable sound** and **Fullscreen**. |
| Host closed tab | Countdown keeps running | Reopen the same address/browser; sign in if needed and open the room. Check whether bidding expired. |
| Laptop slept/server stopped | Restart restores saved state; running timer becomes paused | Restart with the same data directory; reconnect and **Resume bidding**. Sleep without restart may expire the timer instead; reopen if allowed. |
| Wrong-password lockout | Five failures/IP; up to 15 minutes | Use an existing signed-in browser or wait and check the terminal password. Restart clears the limit but interrupts play. |
| Scores wrong | Logs adjustments; clears tiebreaks | **Recovery → Adjust a team’s score**; enter signed whole points and required reason; **Apply score adjustment**. Recheck prize ties. |
| Prize tie | Shares the rank; no random winner | **Run tiebreaker for 1st**, **2nd** or **3rd**, as offered. Repeat with spares or decide how to share prizes. |
| End early | Stops bidding; unfinished question unscored | Score the current question first if wanted. **Recovery → End the game**, confirm, export. No automatic staged finale. |

### Recovery details

- **Replacement phones:** **Get rejoin link** belongs to the original player under **Roster → Manage**. Scan the QR privately within its displayed expiry (15 minutes). It works once and replaces the old phone's token. Disconnect alone permits **Take over as captain**; removing a captain instead promotes a remaining teammate automatically. Do not remove someone just to recover their phone.
- **Late arrivals:** new players can join when registration is open. A newly created team is not eligible for a question already in progress; move the player to an eligible team with a free seat or wait until the next question.
- **Invalidation:** only the current question is addressable. A matching backup becomes next, or the round loses that question. There is no backwards navigation or direct bid editor. Once the show starts, product editing is locked.
- **Score corrections:** enter **Points to add or subtract** (negative removes points) and **Reason · required**. **Refresh score ledger** shows the updated ledger. Finish or invalidate an unfinished tiebreak before adjusting; later score changes erase existing tiebreak ordering.
- **Restart and sleep:** the restored timer uses the last saved mutation, so it may recover more time than was visible just before shutdown. Sleep alone does not guarantee a pause. Confirm the current stage before resuming. A restart also clears the in-memory login lockout; reserve it for necessary recovery.
- **Early finale:** **Start the finale** requires completing or invalidating all official questions. Immediate **End the game** preserves current scores but skips that staged celebration.

If a host action appears to hang, wait for the connection banner to return live and inspect the current stage. Commands retry automatically while the tab stays open. A full refresh loses any unacknowledged local command, so check the resulting state before sending again.

## After the party

Choose **Recovery → Export results as JSON** and/or **Export results as CSV**; these contain private answers. Make a database backup and stop the launcher with Ctrl-C. Keep the room code with the export: ended rooms are stored but disappear from the room list after restart unless opened again through a retained session/known code. Do not rely on that list as an archive.

**Reset for another game** clears scores, bids, question history and finale results, but reuses the same lineup rather than drawing fresh questions. The checkbox **Keep the teams and players for another game** preserves the roster when checked. Confirm with **Reset game** only after exporting. To change the questions, edit or swap them in the lobby, or import an updated bank and choose **Reload from bank** before starting.
