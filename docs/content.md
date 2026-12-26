# Question content

The shipped source is `content/bank.json`, with research evidence in `content/research-log.json` and local photographs in `content/images/`. Read [the bank's own guide](../content/README.md) for research methods, exact image exceptions and editorial constraints. The game never checks retailer prices automatically during play.

## Three different copies

1. **Shipped bank**: the repository JSON. It is the default and the target of **Reset bank**. The server reads it at startup.
2. **Saved bank**: a whole-bank override stored in SQLite by **Import bank**. It is used for new rooms and **Reload from bank**. It does not overwrite the shipped JSON.
3. **Room lineup**: resolved questions with embedded products, copied when a room is created. **Edit product**, **Edit question**, reordering and swaps affect this copy only, in the lobby. Starting the show locks editing.

**Bank → Export bank** exports the saved bank for new rooms. **Export lineup** includes the current room’s edits, swaps and order. To reuse them in future rooms, import the exported lineup. A results JSON export includes the private room lineup for reference, but is not in the bank-import format. Keep full database backups if you need to restore a room.

## Structure

The schema and cross-reference validator live in `shared/src/content.ts`. The shipped bank has 100 products across 50 questions. Each game starts with 17 official questions, 28 backups and five tiebreakers. Store prices as integer US cents, so $24.99 becomes 2499. Calculate cart totals from the individual prices and quantities.

| Field | Meaning |
| --- | --- |
| `schemaVersion` | 1. |
| `generatedOn` | Most recent price batch freeze date, YYYY-MM-DD. |
| `products` | Unique slug IDs; name, brand, model, description, package size and up to five specs; price, retailer, source URL, verification date and notes; membership/recheck flags; local image and credit; category and difficulty 1–5. Nullable fields use JSON null. |
| `questions` | Unique question ID plus one of the types below, referring to product IDs. |
| `lineup.rounds` | Ordered round1/single (5), round2/cart (5), round3/higher_lower (6), round4/showcase (1), each with ordered question IDs. |
| `lineup.backups` | Spare non-tiebreaker question IDs. Swaps/replacements must match the question type. |
| `lineup.tiebreakers` | At least five tiebreaker question IDs. Each is used at most once in a game. |

| Question type | Required content beyond ID/type |
| --- | --- |
| `single` | One productId. |
| `cart` | Title, nullable subtitle and items containing productId and positive integer quantity. |
| `higher_lower` | One productId and proposedPriceCents, unequal to the actual price. |
| `showcase` | Title, nullable subtitle and items as for a cart; presented item by item, then as a whole. |
| `tiebreaker` | One productId; absolute-distance scoring, no points. |

Cart/showcase answers are the sum of each package price times quantity. Higher/lower compares the actual price to the proposed price. Product IDs, public descriptions, specifications and filenames must not reveal the answer. Prices, models, source URLs, research notes and verification metadata are private host data; retailer and membership status are public.

## Edit a room in the console

Before **Start the show**, open **Questions**. Select a round or search across the entire lineup. Click a row to expand it.

- Follow **Source** to check the retailer page. Choose **Edit**, change the details and **Actual regular retail price**, then **Save product**. The price input takes dollars and cents; JSON takes cents.
- **Edit question → Save question** changes a higher/lower **Proposed price**, or a cart/showcase **Question title** and **Subtitle**. It cannot change question type, products or quantities. Use bank JSON for those changes.
- Use the arrows to move a question within its round. Choose a matching backup, then **Swap**. The old question becomes a backup.
- **Shuffle** changes order within a group. **Shuffle all** does this across all rounds and the tiebreakers. **Draw** and **New lineup** include matching backups for one round or all four. Each draw keeps the same round sizes and aims for three higher and three lower answers. Edited banks with fewer choices use the closest possible balance.
- **Undo** restores the last order and selection while the panel stays open. Product edits remain. The server validates all requested IDs together and applies the order in one operation.
- **Bank → Reload from bank**, confirmed with **Reload lineup**, discards all room question edits, ordering and swaps. Settings and roster remain. This is required after a bank import/reset if you want this existing lobby to use that bank.

There is no live price editor after starting. If a mistake emerges during play, use **Recovery → Invalidate and use backup** or **Invalidate without replacement**. Previously awarded points for the current question are voided in the ledger. An older question cannot be selected for invalidation through the console; explain any manual score adjustment to the guests.

## Export, import and reset the saved bank

Open **Questions → Bank** in the lobby. First use **Export bank** to download question-bank.json privately. Edit that file with a text editor, preserving the schema and IDs/references. It contains answers; do not share it with guests.

Choose **Import a question bank · JSON file** and select the edited file. Parsing/validation errors are listed with their paths and leave the bank unchanged. A valid file opens a confirmation: **Import bank** replaces the saved bank for all rooms created afterwards. Existing rooms keep their copies. Choose **Reload from bank → Reload lineup** in the current lobby to use the import. Import is a whole replacement, not a merge.

**Reset bank**, confirmed with **Reset bank**, removes the override and returns to the shipped bank loaded at server startup. Export changes first. It does not reset rooms, settings, scores or uploaded files. Reload a lobby explicitly. The console permits import/reset only in the lobby; export remains available after starting.

## Re-verify a price

1. Open the source link and select the exact US variant, model, package and retailer channel. Check store/delivery location when relevant. Do this before party night; retailer pages require internet even though the game does not.
2. Record the regular retail price before tax, shipping and delivery fees. Ignore sales, coupons, subscriptions and conditional discounts. A clearly labelled permanent “New lower price” can be the current regular price; preserve an explanatory note.
3. For **Costco Same-Day**, check the same delivery channel and retain the retailer name and pricing note. For **cars**, verify the manufacturer’s US starting MSRP for the exact model year and trim. Exclude destination fees, tax, title, license and optional equipment.
4. Update **Actual regular retail price**, **Verified on**, **Price note** and changed product details. Clear **Price needs re-checking** only after actually confirming the exact product page. If unverifiable, flag it or replace the product; do not invent a current price.
5. For repository edits, update the corresponding research-log entry, including observation text, method/date and source. Change the freeze date only when the bank's verification dates still satisfy the research rules. Recheck higher/lower proposals after price changes; they must differ from actual prices.
6. Save/import as appropriate and inspect the room after reloading. No validator can establish that a retailer still charges the recorded price.

## Product images

For a room edit: **Questions → open a row → Edit → Upload a product image** accepts JPEG, PNG or static WebP. The server checks file structure, enforces 5 MiB maximum and dimensions up to 40 million pixels, stores an opaque random filename in the data directory's uploads folder, and fills **Local image filename**. Set **Image credit**, then **Save product**; uploading alone does not attach the image. For future rooms, put that returned filename and credit in the bank you import. Uploaded images need a data backup; exporting bank JSON does not package them.

For shipped content, add the exact variant's local photo to `content/images/`, use a basename in the product's image field and record the source in imageCredit and the research log. The shipped-bank validator expects the product ID as the image basename, a supported image extension, and at most 500,000 bytes; follow the [bank guide](../content/README.md#photos-and-fallback-illustrations) for dimensions and provenance. Do not hotlink or encode a price in the filename. A missing photo should use null for both image and imageCredit; a category illustration is then shown. Failed image loads also fall back visually. The console does not resize/compress images or verify that they depict the right variant, and unused uploads are not automatically deleted.

## Validate

Run from the repository root:

```sh
node content/validate.mjs
```

The equivalent npm entry is documented in the [README](../README.md#development-and-checks). This zero-dependency, offline validator reads the **shipped** bank and research log, and checks schema, references, counts, category coverage, product reuse, price/ID/filename secrecy, research dates/methods, higher/lower balance and distance, image files and fallback illustrations. It prints all found violations and exits nonzero on failure. It cannot be pointed at an exported bank with a command-line argument; it always reads the content beside the script.

Console import uses the shared structural/cross-reference validator, not that full editorial/research/image audit. It does not visit source URLs, check image existence or enforce all shipped-content research standards. Review imported content manually. Editing the repository JSON requires restarting the server to load that shipped copy; a saved bank override will still take precedence until reset.
