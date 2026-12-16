# Gift cards component

## Purpose and facilities
Gift cards for an amount (keeping a balance that staff take from in parts), for one service (worth that service's full price at booking, whatever it costs then), or for a pack of sessions of one service bought under a promotion. A purchase is kept with an id and a token from the moment its payment starts, on the payments component's hosted checkout or in an app's payment sheet; when the payment completes, `fulfil` issues the card exactly once, however often or however concurrently the provider repeats its webhook, and the buyer reads the purchase and its card with the id and token. Staff give cards away (`issueFree`), look them up and redeem a session, or part of an amount card's balance; the booking flow checks a card (`usable`), takes its value off the basket (`cardValue`) and uses it up when a customer cancels late (`consume`). A customer's wallet asks for the purchases and cards of a confirmed address. Codes come from the voucher-codes component; cards and purchases are documents of the records store's `giftCards` and `giftCardPurchases` collections. The rules (value against a basket, usability, the public and staff views, purchase checks and booking links) run in the browser as well as on the server.

Facilities: `gift-cards` (Sell gift cards through hosted checkout or an app's payment sheet, keep each purchase and issue its card once, give cards away, and look up, check, value and redeem them, a session or part of a balance at a time).

## User inputs
`minimumAmount` and `maximumAmount` bound what an amount or service card may cost, in minor units of the shop's currency (3000 and 50000 are 30.00 and 500.00 EUR); a pack is priced by its promotion and not bound. `validityDays` is how long a card is valid from issue (365).

- `minimumAmount` (integer; optional; default `3000`)
- `maximumAmount` (integer; optional; default `50000`)
- `validityDays` (integer; optional; default `365`)

## Artefacts and dependencies
`component.json` maps every `implementation/` source into `components/gift-cards/`:

- `implementation/server/gift-cards.ts` -> `components/gift-cards/server/gift-cards.ts`
- `implementation/server/index.ts` -> `components/gift-cards/server/index.ts`
- `implementation/web/index.ts` -> `components/gift-cards/web/index.ts`
- `implementation/web/rules.ts` -> `components/gift-cards/web/rules.ts`
- `implementation/web/settings.ts` -> `components/gift-cards/web/settings.ts`

Dependencies: none.
`tools.lock.json` pins verification tools: node 26.5. Licence: `Apache-2.0` (`LICENCE`, `NOTICE`).

## Provided interfaces
- `interfaces/gift-cards.json` defines `gift-cards` (com.clodhub/gift-cards) version 1.0.0.

## Required interfaces
- `records` (com.clodhub/records) version 1.0.0: the shop's records store (memory-records or mongodb-records); cards are kept in its `giftCards` collection (`GIFT_CARDS_COLLECTION`), with unique indexes on `code` and `checkoutId` that the service creates before its first write, and purchases in its `giftCardPurchases` collection (`PURCHASES_COLLECTION`).
- `voucher-codes` (com.clodhub/voucher-codes) version 1.0.0: the voucher-codes component; new cards take `generate()` codes through `withRetry`, and every code a person gives is read with `normalise()`.
- `payments` (com.clodhub/payments) version 1.0.0: hosted creation and authoritative checkout lookup. Cards take the client's `currency`.
- `native-payments` (com.clodhub/native-payments) version 1.0.0: optional native creation and authoritative payment lookup.

## Integration
Server: create the service once per process with `createGiftCards({ records, codes, payments })`; cards take the payments client's currency. The purchase route passes the buyer's form to `checkout(input, payment, { pack })` with the service's price looked up in the catalogue (never taken from the browser) and, for a pack, the promotion's pack price; `payment` is `{ kind: "checkout", successUrl, cancelUrl }` for the provider's page, where the buyer is sent to the returned `checkout.url`, or `{ kind: "sheet", ephemeralKeyVersion }` for an app's payment sheet, which takes the returned `sheet`. The buyer keeps the returned `id` and `token`, and `purchase(id, token)` shows the purchase (pending, paid or expired) with its card once paid. The payments webhook passes every completed payment whose metadata `kind` is `gift` to `fulfil(summary)`; when `created` is true the application sends the card's emails, with `bookingPath(card, prefix)` as the booking link. Staff pages use `lookup`, `adminView`, `redeem` (with `{ amount }` to take part of an amount card) and `issueFree`; the public code check is `validate`. A customer's wallet (an app installed after the purchases) asks `purchasesByEmail(email)` and `cardsByEmail(email)` once email verification has confirmed the address. The reservations component takes the service as its optional gift-cards input (`usable`, `cardValue`, `consume`). Browser: the purchase form checks input with `validatePurchase` and the reserve page values a card with `cardValue`, both from the web entry module.

## Creation recovery

Pass `requestKey` in checkout options and retain it across unknown outcomes. An optional lowercase 64-character `requestFingerprint` binds original request fields independently of later catalogue changes. Call `resumeCheckout(requestKey,fingerprint)` before repricing retries; null means that no local intent exists for that key. Stored provider requests retain exact money, the original key, canonical request time and expiry.

Schedule `recover(limit)` with 1 to 100 attempts, then pass its paid summaries to the usual fulfilment handler. Null provider lookups remain unknown. Unknown outcomes retain their records; creation older than 23 hours requires reconciliation. Native client secrets are transient and excluded from stored outcomes and purchase views.

These source changes are unverified and require replacement class and release metadata.

## Consumption recovery

`consume(code, requestKey)` requires a caller-stable organisation-scoped identifier. The provider writes its permanent code binding in `giftCardConsumptionRequests` before effects, then commits the receipt and session/balance change atomically in the card document. Retries return that receipt; identifier reuse for another code throws `CONFLICT`. Storage failure remains unknown. Cards retain up to 4096 receipts and never evict them.

Records exports and restores retain the binding collection alongside cards, purchases and embedded receipts.

## Visual definition and connected examples
`visual/definition.json` maps its ports to the provided and required interfaces. `visual/examples/connected.json` connects the component to an illustrative application consumer. Both image formats and a text description are retained under `visual/output/`.

## Infrastructure
No service or account of its own: cards and purchases are kept in the records store the application passes in, and payments use the payments component's account.

## Verification
`tests/web.test.ts` checks the settings template and its defaults, the purchase checks (required fields, addresses in lower case, bounds for amount and service cards, packs), card values against a basket (an amount card by its balance), usability, the public and staff views, booking links, the purchase kept at checkout with its payment request and metadata, a payment that cannot start leaving no purchase, an app's sheet payment that does not expire, the purchase read by its id and token (pending, paid with its card, expired after its checkout's end, then paid by a late payment), the purchases and cards of an address, fulfilment once per payment under three concurrent deliveries, refused summaries (not paid, not a gift, no such purchase, another amount or currency), free cards and code collisions, lookups of typed codes, redemption of sessions under concurrency, balances taken in parts under concurrency, expiry, late-cancellation use, export and import of the cards and purchases with the records store, and the example. The gift-cards class suite (`classes/gift-cards-class/check.mjs`) checks the shared contract against any implementation with doubles of the records store, the voucher codes and a payments client.

- `node --test tests/web.test.ts` (web, required-local; tools: node 26.5)

## Scenarios and presentation
Pablo buys Example Shop's Example service 1 card (60 minutes, 75.00 EUR) for Marta: the purchase is kept while he pays, the webhook issues `KQ7M-3TXA-HP9C` and the shop emails Marta the link `/reserve?item=example-service-1&minutes=60&locked=true&gift=KQ7M-3TXA-HP9C`. When the service costs 80.00 EUR a year later, the card still pays for it. A regular customer buys a pack of five Example service 2s at 20% off; staff redeem one session at each visit and the card is used up on the fifth. A 100.00 EUR card pays 60.00 EUR at the desk and keeps 40.00 EUR for the next visit.

## Updates and removal
Patch updates replace the files only. Cards and purchases are documents of the records store's `giftCards` and `giftCardPurchases` collections (`interfaces/gift-card.schema.json`, `interfaces/gift-card-purchase.schema.json`), exported and imported with the rest of the store. Removing the component leaves the cards and purchases in the store, but nothing accepts them any more.
