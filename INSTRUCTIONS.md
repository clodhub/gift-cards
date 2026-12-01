# Gift cards instructions

## For the agent
Select this component for the gift-cards slot when the owner sells gift cards or promotion packs. Connect `records` to the shop's records store, `voucher-codes` to the voucher-codes component and `payments` to the payments component. Keep the amount bounds and validity unless the owner gives others; amounts are in minor units of the shop's currency.

- Select package `pkg:clod/com.clodhub/gift-cards` version `0.2.0`.
- Settings to configure:
  - `minimumAmount` (integer; optional; default `3000`)
  - `maximumAmount` (integer; optional; default `50000`)
  - `validityDays` (integer; optional; default `365`)
- Connect the provided `gift-cards` (com.clodhub/gift-cards 1.0.0) to the storefront and, when booking is included, to reservations.
- Supply `records` (com.clodhub/records 1.0.0) from the records slot.
- Supply `voucher-codes` (com.clodhub/voucher-codes 1.0.0) from the voucher-codes component.
- Supply `payments` (com.clodhub/payments 1.0.0) from the payments slot.
- No accounts or keys of its own: the payment keys belong to the payments component.

## For the developer
Nothing to supply beyond the payments component's keys. Route completed checkouts and sheet payments with metadata kind `gift` from the payments webhook to `fulfil`, and look service prices up in the catalogue before `checkout`. If the shop requires a confirmed sender address, check it (email-verification) before `checkout`; always confirm the address before `purchasesByEmail` and `cardsByEmail`. Send the card emails after `fulfil` returns `created: true` and after `issueFree`; the message and names are the buyer's text, so escape them in HTML.

## How to check
From the component directory:

- `node --test tests/web.test.ts` (web, required-local; tools: node 26.5)
- `python3 -m clod review <digest> --store STORE --policy POLICY --trusted --allow-network` runs the packaged checks.
