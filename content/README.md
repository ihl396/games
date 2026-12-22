# Christmas price bank

The bank contains **66 products and 39 questions**. A game uses 15 official questions, with 19 backups and five tiebreakers. Each product belongs to one question.

The original 46 prices were frozen on December 5, 2026. The December 21 update adds ten products from IKEA US and ten from Target, including the [BILLY bookcase](https://www.ikea.com/us/en/p/billy-bookcase-white-20522046/), [VINTERFINT Santa jar](https://www.ikea.com/us/en/p/vinterfint-jar-with-lid-santa-claus-red-90646326/) and [LEGO Icons Bonsai Tree](https://www.target.com/p/-/A-80130323). Product and research records retain the actual verification dates. All prices use the retailer or manufacturer's product page.

The new items supply five singles, six higher/lower questions, the **Stocking Stuffers** cart and **The Cozy Reading Nook** showcase. They start in Backups. Use **Questions → New lineup** in a lobby to mix them into the game, or **Draw** for one round. The opening lineup remains unchanged for existing rehearsals.

| Category | Products |
| --- | ---: |
| household | 12 |
| grocery | 16 |
| christmas_decor | 6 |
| kitchen_appliance | 6 |
| electronics | 6 |
| luxury_home | 4 |
| novelty | 4 |
| surprisingly_expensive | 2 |
| pet | 2 |
| personal_care | 4 |
| party_supplies | 4 |

## Research and pricing

Live web searches located candidates. Their product pages were then opened to
observe the selected variant, package contents, displayed price and product
details. Manufacturer page HTML also supplied variant-specific information and
photo URLs when necessary. Search-result prices were not used as substitutes
for the opened page. `research-log.json` records the observed price text,
source URL, method, date and relevant exceptions for each product. Observation
dates use day precision (`YYYY-MM-DD`); no precise capture time is implied.

Prices are integer US cents for one stated package, before tax, shipping,
delivery fees, coupons, subscriptions, card discounts or conditional multi-buy
offers. A displayed regular price takes precedence over a temporary sale price;
those decisions are stated in `priceNote`. Target's explicitly labeled **New
lower price** for Swiss Miss and Jet-Puffed is treated as the current regular
price, rather than the historical price shown beside it. No price was estimated
or rounded.

**The Costco Haul uses Costco Same-Day prices**, fulfilled through Instacart,
not warehouse shelf prices. All five products say this in `priceNote`, use
`membershipPricing: true`, and the cart subtitle identifies the channel. The
displayed item prices were observed without setting a delivery ZIP code.
Location and channel can change the price, so the host should read that subtitle
aloud and use the frozen values consistently.

The official higher/lower round has three higher answers and three lower
answers. Its proposed prices differ from actual prices by approximately
23–30%; the backups contain four answers in each direction. Proposed prices are
game prompts, not claimed retail prices. Cart and showcase totals are derived
from package prices multiplied by the stated quantities and are never stored.
Difficulty is an editorial 1–5 rating of guessing difficulty.

Retailer limitations encountered:

- Main Costco.com pages did not expose useful prices without warehouse/location
  context. The bank instead uses observed Costco Same-Day product pages.
- The opened Walmart holiday-lights page did not expose a usable purchase price;
  that candidate was dropped. No Walmart price is in the bank.
- YETI and Breville intermittently returned HTTP 403 to direct HTML requests.
  Successful product-page access and subsequent image retrieval supplied the
  included prices and photos.
- A Walkers cookie page's title and package image disagreed on size, so that
  candidate was replaced with Biscoff. The Melissa & Doug lion page gives
  conflicting dimensions; dimension claims are omitted, and the exact retailer
  item is identified in `model` and the research notes.

## Re-verify or edit

1. Open the product's `sourceUrl` and select the exact size, color, model and
   package listed in the bank. Use a US storefront and note any selected store
   or delivery location. Confirm that this exact product remains offered.
2. Read the displayed regular price. Ignore temporary sales and conditional
   discounts; record both observed amounts in the log when relevant. If the
   price or variant cannot be verified, do not guess. Replace the product with
   a newly researched one, or flag the uncertainty honestly.
3. Update `priceCents`, `verifiedOn`, `priceNote` and any changed details in the
   product. Update the matching research entry's `sourceUrl`, exact
   `observedPriceText`, `observedAt`, `method` and `notes`. `observedAt` and
   `verifiedOn` are the same date. Set `needsRecheck` to `false` only for
   `product_page`; set it to `true` for `retailer_listing` or `search_snippet`.
   Non-product-page methods must remain a minority.
4. Record `frozenOn` in each research entry. Each price must be observed within
   14 days before or on its freeze date. Set `generatedOn` to the latest batch date.
   Retain the original dates for unchanged prices. Verify earlier sources again
   before changing their recorded dates. Reconsider higher/lower proposals after a
   price change: they must remain unequal, 10–60% away from actual, with the
   official round split 3/3 and both directions among backups. Aim for 15–40%.
5. For a replacement, choose a unique slug describing the variant and size,
   update all question references and the research entry, and rename its photo
   to match. IDs and filenames must not encode prices. Keep category minimums,
   lineup counts and the no-reuse rule; adding the same product under another
   ID does not make it a distinct product.
6. Update the two exception lists below, then run from the worktree root:

   ```sh
   node content/validate.mjs
   ```

The validator needs Node 22 and no dependencies or network access. It reports
all structural violations and exits non-zero on failure. It cannot prove that
a webpage was observed or that a retailer has not changed its price; source
inspection remains part of re-verification. A game room already started uses
its own frozen copy; editing this bank does not change that room.

## Photos and fallback illustrations

All 66 products have downloaded photos. Each `image` is a basename under
`content/images/`, with the exact product ID and a `.jpg` extension. Photos were
checked for the correct variant, resized or re-encoded locally, and kept below
500,000 bytes. `imageCredit` names the supplying domain; the research notes
retain the observed image URL and the downloaded and stored dimensions.
Manufacturer and retailer photographs remain credited to their sources.

Sixty-one photos have a long side of at least 800 pixels. The following five
Costco photos were available from the linked product gallery at 600 × 600;
they were retained at that source resolution without artificial enlargement:

- `kirkland-bath-tissue-30-rolls-380-sheets`
- `kirkland-paper-towels-12-rolls-160-sheets`
- `kirkland-cashews-sea-salt-2-5-lb`
- `kirkland-napkins-4-packs-280-count`
- `kirkland-ultrashine-fresh-pacs-105-count`

To replace a photo, download the exact product's image, check the variant,
resize/re-encode to at most 500,000 bytes, and update the credit and research
notes. Do not hotlink or use a similar product. If a matching image is
unavailable, set both `image` and `imageCredit` to `null`.

The 11 original, self-contained SVG illustrations in `images/fallback/` use
the specified evergreen, red, gold, ivory and charcoal palette. They have a
1280 × 800 viewBox, large category symbols and no external assets, scripts,
logos or copied show artwork. A null product photo uses its category fallback.

## Products needing recheck

None (0). All 66 prices have product-page evidence.

## Products without an image

None (0). All 66 products have a local matching photograph.
