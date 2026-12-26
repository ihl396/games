# Christmas price bank

The bank contains **100 products and 50 questions**. Each product belongs to one question. The opening lineup uses 40 products across 17 questions. Another 28 questions serve as backups and five as tiebreakers.

The original 46 prices were frozen on December 5, 2026. The December 21 update added ten products from IKEA US and ten from Target, including the [BILLY bookcase](https://www.ikea.com/us/en/p/billy-bookcase-white-20522046/), [VINTERFINT Santa jar](https://www.ikea.com/us/en/p/vinterfint-jar-with-lid-santa-claus-red-90646326/) and [LEGO Icons Bonsai Tree](https://www.target.com/p/-/A-80130323). The December 25 update added 34 products from Target, Costco Same-Day and Mazda USA, including cars, golf gear and clothing. Product and research records retain the verification dates for each batch.

The opening lineup has five singles, five carts, six higher/lower questions and one showcase. In the lobby, use **Questions → New lineup** to mix in backups across all four rounds, or **Draw** for one round.

| Category | Products |
| --- | ---: |
| household | 17 |
| grocery | 26 |
| christmas_decor | 6 |
| kitchen_appliance | 6 |
| electronics | 13 |
| luxury_home | 4 |
| novelty | 4 |
| surprisingly_expensive | 2 |
| pet | 2 |
| personal_care | 4 |
| party_supplies | 4 |
| cars | 3 |
| golf | 4 |
| clothing | 5 |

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

**Both Costco carts** use Costco Same-Day membership prices via Instacart.
All ten products have `membershipPricing: true`. The cart subtitles identify
the channel. Prices can vary by location and differ from warehouse shelf
prices, so read the subtitle aloud and use the recorded values consistently.

**Cars** use Mazda USA’s starting MSRP for the listed model year and trim.
Exclude destination charges, tax, title, license and optional equipment.

The opening higher/lower round has three higher answers and three lower
answers. Its proposed prices differ from actual prices by approximately
19–29%. The backups contain five higher and six lower answers. Proposed prices
are game prompts. Cart and showcase totals are derived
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

All 100 products have local images under `content/images/`. Each `image`
filename uses the exact product ID and a `.jpg` or `.png` extension. Files
are at most 500,000 bytes. The `imageCredit` field identifies the source,
with additional details in the research log.

Eighty-nine images have a long side of at least 800 pixels. The ten Costco
Same-Day images measure 600 × 600 pixels. The Mazda CX-90 image
(`mazda-cx-90-turbo-select-2027.png`) measures 400 × 225 pixels.

To replace a photo, download the exact product's image, check the variant,
resize/re-encode to at most 500,000 bytes, and update the credit and research
notes. Do not hotlink or use a similar product. If a matching image is
unavailable, set both `image` and `imageCredit` to `null`.

The 14 original, self-contained SVG illustrations in `images/fallback/` use
the specified evergreen, red, gold, ivory and charcoal palette. They have a
1280 × 800 viewBox, large category symbols and no external assets, scripts,
logos or copied show artwork. A null product photo uses its category fallback.

## Products needing recheck

None (0). All 100 prices have product-page evidence.

## Products without an image

None (0). All 100 products have a local matching image.
