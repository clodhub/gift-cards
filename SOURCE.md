# Source mapping

Reference revision: `219d7dc979278f850fe0efd83c5e11eee26c3217` of `george-mcintyre/totalsculpt` (the totalsculpt.com web monorepo). Paths below are relative to that repository's root; `src/` stands for `web/apps/beauty-center/src/`.

- `implementation/web/rules.ts` <-
  - the card document: `src/lib/collections.ts:4-25` (`VoucherDoc`);
  - matching and value against a basket: `src/lib/gift-card-rules.ts:1-37` (`giftCardMatchesItem`, `giftCardValueCents`);
  - usability: `src/app/api/reserve/route.ts:179-194`, `src/app/api/gift-cards/validate/route.ts:14-24`;
  - the public view: `src/app/api/gift-cards/validate/route.ts:26-33`; the staff view with its effective status: `src/app/api/gift-cards/lookup/route.ts:18-35`;
  - purchase checks: `src/app/api/gift-cards/checkout/route.ts:24-26,40-42,64-67`, `src/app/api/gift-cards/admin-create/route.ts:41-56`, `src/app/[locale]/gift-cards/page.tsx:262-295` (a pack is bought for oneself: the recipient is the sender);
  - the booking link: `src/lib/email.ts:61-65`.
  - Generalised: the source's monetary and service cards become `amount` and `item` cards; euros become minor units of the shop's currency, and each card records its currency; the 30 to 500 euro bounds and the one-year validity are settings (`validityDays` counts days from issue where the source added a calendar year); promotion cards become packs (`promotionId`, `sessionsTotal`, `sessionsUsed`, from `redemptionsTotal` and `redemptionsUsed`) and keep their discount and the chosen length (`minutes`) on the card; an amount card matches no basket line and is worth its balance; addresses are checked as addresses and kept in lower case, text has length limits, and an unknown language becomes `en`.
  - Left behind: the deposit arithmetic (`src/lib/gift-card-rules.ts:39-47`, now booking-policy's `depositAndBalance`).
- `implementation/server/gift-cards.ts` <-
  - checkout: `src/app/api/gift-cards/checkout/route.ts:6-129`, with the pack price of `:52-63`;
  - fulfilment once per checkout: `src/app/api/gift-cards/webhook/route.ts:24-71` (dispatch on `metadata.kind`, the parameters read back from metadata, the existing-card branch), `src/lib/gift-fulfilment.ts:85-142` (`issueGift`: the document, `admin-<code>` for free cards, the retry on a taken code);
  - free cards: `src/app/api/gift-cards/admin-create/route.ts:19-82`;
  - lookup, validation and redemption: `src/app/api/gift-cards/lookup/route.ts`, `src/app/api/gift-cards/validate/route.ts`, `src/app/api/gift-cards/redeem/route.ts`, `src/app/[locale]/admin/gift-cards/page.tsx:53-132`;
  - the check before booking: `src/app/api/reserve/route.ts:179-194`; the session used by a late cancellation: `src/app/api/reservations/cancel/route.ts:56-77`;
  - indexes: `src/lib/db-init.ts:6-11`.
  - Generalised: the purchase is kept with a token for the buyer before its payment starts, and its payment goes through the payments component's `createCheckout` or `createSheetPayment` with metadata `kind` `gift` and the purchase's id; the unique `stripeSessionId` becomes `checkoutId`, and `paymentReference` keeps what a refund names; `consume` uses one session and stops at the last; the service creates its indexes before its first write; codes come from the voucher-codes component and are normalised before every lookup.
  - Also: fulfilment issues nothing for an unpaid checkout or metadata that does not describe a card, and two deliveries at once give one card; redemption claims a session with a compare-and-set on `sessionsUsed`, so concurrent redemptions never pass the card's sessions, and an amount card keeps a balance taken in parts with a compare-and-set on `balance`.
  - Left behind: the emails (`src/lib/gift-fulfilment.ts:37-74`, `src/lib/email.ts:35-126`): the application sends them from the card `fulfil` and `issueFree` return, with `bookingPath`; the hold count of open bookings (`src/app/api/reserve/route.ts:195-210`) and `GIFT_CARD_NOT_APPLICABLE` (`:251-257`), which are reservations'; the staff PIN checks (`isPromoAuthed`), which are staff-access's.
- `implementation/web/settings.ts`: new; the settings template clod renders at install.
- `implementation/web/index.ts`, `implementation/server/index.ts`: new; the entry modules.
- `tests/web.test.ts`: new; the test names name the source behaviours kept. `tests/fixtures/records.ts` is a byte copy of memory-records' engine; `tests/fixtures/doubles.ts` holds doubles of the voucher codes and of a payments client.
- `examples/consumer.ts`: new.
