import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as web from "../implementation/web/index.ts";
import {
  DEFAULT_SETTINGS, GIFT_CARDS_COLLECTION, PURCHASES_COLLECTION, adminView, bookingPath, cardValue, createGiftCards, installedSettings, matchesItem,
  publicView, settingsFrom, usability, validatePurchase,
} from "../implementation/server/index.ts";
import type { CheckoutResult, GiftCard } from "../implementation/server/index.ts";
import { createStore } from "./fixtures/records.ts";
import { createCodes, createPayments } from "./fixtures/doubles.ts";
import { importRendered, placeholders } from "./render.ts";
import { giveService } from "../examples/consumer.ts";

const template = new URL("../implementation/web/settings.ts", import.meta.url);
const DAY = 24 * 3600 * 1000;
const START = Date.parse("2026-05-04T09:00:00.000Z");
const buyer = { recipientName: "Marta", recipientEmail: "marta@example.com", senderName: "Pablo", senderEmail: "pablo@example.com", message: "Happy birthday", language: "en" };
const urls = { kind: "checkout" as const, successUrl: "https://shop.example.com/en/gift-cards/success?checkout={CHECKOUT_ID}", cancelUrl: "https://shop.example.com/en/gift-cards" };
const sheet = { kind: "sheet" as const, ephemeralKeyVersion: "2020-08-27" };
const basket = [
  { itemSlug: "example-service-1", itemName: "Example service 1", price: 6000 },
  { itemSlug: "example-service-2", itemName: "Example service 2", price: 8000 },
];

test("hosted-only gift cards do not require a native payment client", async () => {
  const { records, codes, payments, now } = shop();
  const cards = createGiftCards({ records, codes, payments: { currency: "EUR", createCheckout: payments.createCheckout.bind(payments) }, now });
  const input = { ...buyer, kind: "amount", amount: 5000 };
  assert.equal((await cards.checkout(input, urls)).ok, true);
  const result = await cards.checkout(input, sheet);
  assert.ok(!result.ok && result.code === "CHECKOUT_FAILED");
  assert.equal(result.reason, "NOT_CONFIGURED");
});

function card(fields: Partial<GiftCard> = {}): GiftCard {
  return {
    _id: "c1", code: "ABCD-EFGH-JKMN", kind: "amount", amount: 5000, currency: "EUR", itemName: "", itemSlug: null, minutes: null, ...buyer,
    status: "issued", checkoutId: "cs_1", paymentReference: "pi_1", issuedBy: "payment", issuedAt: new Date(START), redeemedAt: null,
    expiresAt: new Date(START + 365 * DAY), promotionId: null, discountPercent: null, sessionsTotal: 1, sessionsUsed: 0,
    balance: fields.kind === "item" ? null : 5000, ...fields,
  };
}

// The payment a started purchase is paid by: its checkout or its sheet payment.
function paymentOf(result: CheckoutResult): string {
  assert.ok(result.ok, JSON.stringify(result));
  return result.kind === "checkout" ? result.checkout.id : result.sheet.id;
}

function shop(options: { sequence?: string[]; fail?: string; settings?: Record<string, number> } = {}) {
  let clock = START;
  const now = () => new Date(clock);
  const records = createStore({ now });
  const codes = createCodes({ seed: 3, sequence: options.sequence });
  const payments = createPayments({ fail: options.fail });
  const giftCards = createGiftCards({ records, codes, payments, nativePayments: payments, now, settings: options.settings });
  return { records, codes, payments, giftCards, now, advance: (ms: number) => { clock += ms; } };
}

test("the settings template names the three settings and renders to the defaults", async () => {
  assert.deepEqual(placeholders(template).sort(), ["maximumAmount", "minimumAmount", "validityDays"]);
  // The defaults declared in authoring/spec.json collect.
  const rendered = await importRendered<{ rawSettings: Record<string, string> }>(template, { minimumAmount: 3000, maximumAmount: 50000, validityDays: 365 });
  assert.deepEqual(settingsFrom(rendered.rawSettings), DEFAULT_SETTINGS);
  assert.deepEqual(installedSettings(), DEFAULT_SETTINGS);
  assert.deepEqual(settingsFrom({ minimumAmount: "1000", maximumAmount: "20000", validityDays: "180" }), { minimumAmount: 1000, maximumAmount: 20000, validityDays: 180 });
  assert.throws(() => settingsFrom({ minimumAmount: "0" }), RangeError);
  assert.throws(() => settingsFrom({ maximumAmount: 2000 }), /at least minimumAmount/);
  assert.throws(() => settingsFrom({ validityDays: "4000" }), RangeError);
});

test("the web entry carries the rules the server re-exports", () => {
  for (const name of ["matchesItem", "cardValue", "usability", "publicView", "adminView", "validatePurchase", "bookingPath", "settingsFrom", "installedSettings"] as const) {
    assert.equal(web[name], { matchesItem, cardValue, usability, publicView, adminView, validatePurchase, bookingPath, settingsFrom, installedSettings }[name]);
  }
});

test("purchases: the fields the checkout route required, bounds for amount and item cards", () => {
  assert.equal(validatePurchase({ ...buyer, amount: 5000 }).ok, true);
  assert.deepEqual(validatePurchase({ ...buyer, recipientName: "", amount: 5000 }), { ok: false, code: "MISSING_FIELDS" });
  assert.deepEqual(validatePurchase("not an object"), { ok: false, code: "MISSING_FIELDS" });
  assert.deepEqual(validatePurchase({ ...buyer, senderEmail: "pablo.example.com", amount: 5000 }), { ok: false, code: "INVALID_EMAIL" });
  assert.deepEqual(validatePurchase({ ...buyer, amount: 2999 }), { ok: false, code: "INVALID_AMOUNT" });
  assert.deepEqual(validatePurchase({ ...buyer, amount: 50001 }), { ok: false, code: "INVALID_AMOUNT" });
  assert.deepEqual(validatePurchase({ ...buyer, amount: "50.5" }), { ok: false, code: "INVALID_AMOUNT" });
  // An item card names its item and is bounded too.
  assert.deepEqual(validatePurchase({ ...buyer, kind: "item", amount: 7500 }), { ok: false, code: "MISSING_ITEM" });
  assert.deepEqual(validatePurchase({ ...buyer, kind: "item", itemName: "Example service 1", amount: 60000 }), { ok: false, code: "INVALID_AMOUNT" });
  assert.deepEqual(validatePurchase({ ...buyer, senderName: "x".repeat(101), amount: 5000 }), { ok: false, code: "TOO_LONG" });
  const item = validatePurchase({ ...buyer, kind: "item", itemName: "Example service 1", itemSlug: "example-service-1", minutes: "60", amount: "7000" });
  assert.ok(item.ok);
  assert.deepEqual(item.purchase, { kind: "item", amount: 7000, itemName: "Example service 1", itemSlug: "example-service-1", minutes: 60, ...buyer,
    promotionId: null, discountPercent: null, sessionsTotal: 1 });
  const amount = validatePurchase({ ...buyer, itemName: "ignored", itemSlug: "ignored", amount: 4000, language: "" });
  assert.ok(amount.ok);
  assert.equal(amount.purchase.itemName, "");
  assert.equal(amount.purchase.itemSlug, null);
  assert.equal(amount.purchase.language, "en");
  assert.equal(validatePurchase({ ...buyer, amount: 1000 }, { minimumAmount: 1000, maximumAmount: 2000, validityDays: 30 }).ok, true);
});

test("a pack is an item card of N sessions at the pack price, bought for oneself", () => {
  const pack = { promotionId: "p1", packSize: 4, discountPercent: 25, price: 18000 };
  const result = validatePurchase({ senderName: "Pablo", senderEmail: "pablo@example.com", itemName: "Example service 1", itemSlug: "example-service-1", minutes: 60 }, DEFAULT_SETTINGS, pack);
  assert.ok(result.ok);
  assert.equal(result.purchase.kind, "item");
  assert.equal(result.purchase.amount, 18000);
  assert.equal(result.purchase.sessionsTotal, 4);
  assert.equal(result.purchase.discountPercent, 25);
  assert.equal(result.purchase.recipientEmail, "pablo@example.com");
  // The pack price is not held to the card bounds.
  assert.equal(validatePurchase({ ...buyer, itemName: "Example service 2", itemSlug: "example-service-2" }, DEFAULT_SETTINGS, { ...pack, price: 90000 }).ok, true);
  assert.deepEqual(validatePurchase({ ...buyer, itemName: "Example service 2" }, DEFAULT_SETTINGS, pack), { ok: false, code: "MISSING_ITEM" });
  assert.throws(() => validatePurchase({ ...buyer }, DEFAULT_SETTINGS, { ...pack, discountPercent: 101 }), RangeError);
  assert.throws(() => validatePurchase({ ...buyer }, DEFAULT_SETTINGS, { ...pack, promotionId: "" }), RangeError);
});

test("card value against a basket: what is left on an amount card, an item's full price", () => {
  assert.equal(cardValue(card(), basket), 5000);
  assert.equal(cardValue(card({ balance: 1250 }), basket), 1250);
  assert.equal(cardValue(card({ kind: "item", amount: 7000, itemSlug: "example-service-1", itemName: "Example service 1" }), basket), 6000);
  assert.equal(cardValue(card({ kind: "item", itemName: "  example SERVICE 2 " }), basket), 8000);
  assert.equal(cardValue(card({ kind: "item", itemSlug: "hot-stones", itemName: "Example service 2" }), basket), 0);
  assert.equal(cardValue(card({ kind: "item", itemSlug: "example-service-2", itemName: "Example service 2", promotionId: "p1", sessionsTotal: 4 }), basket), 8000);
  assert.equal(cardValue(card({ kind: "item", itemName: "Example service 2" }), [{ itemSlug: "example-service-2", itemName: "Example service 2" }]), 0);
  assert.equal(matchesItem(card({ kind: "item", itemSlug: "example-service-2", itemName: "x" }), { itemSlug: "example-service-2", itemName: "y" }), true);
  assert.equal(matchesItem(card({ kind: "item", itemName: "" }), { itemSlug: "a", itemName: "" }), false);
  assert.equal(matchesItem(card(), basket[0]), false);
});

test("usability: missing, expired, used up, or the sessions left", () => {
  const now = new Date(START);
  assert.deepEqual(usability(null, now), { ok: false, reason: "not_found" });
  assert.deepEqual(usability(card(), now), { ok: true, sessionsLeft: 1 });
  assert.deepEqual(usability(card({ expiresAt: now }), now), { ok: true, sessionsLeft: 1 });
  assert.deepEqual(usability(card({ expiresAt: new Date(START - 1) }), now), { ok: false, reason: "expired" });
  assert.deepEqual(usability(card({ sessionsUsed: 1 }), now), { ok: false, reason: "redeemed" });
  assert.deepEqual(usability(card({ status: "redeemed" }), now), { ok: false, reason: "redeemed" });
  assert.deepEqual(usability(card({ sessionsTotal: 5, sessionsUsed: 2 }), now), { ok: true, sessionsLeft: 3 });
});

test("views: no personal data in public, the effective status for staff", () => {
  const view = publicView(card({ kind: "item", itemName: "Example service 2", itemSlug: "example-service-2", promotionId: "p1", sessionsTotal: 5, sessionsUsed: 2 }));
  assert.deepEqual(Object.keys(view).sort(), ["amount", "balance", "code", "currency", "expiresAt", "itemName", "itemSlug", "kind", "minutes", "pack", "sessionsLeft", "sessionsTotal"]);
  assert.equal(view.balance, null);
  assert.equal(publicView(card({ balance: 1250 })).balance, 1250);
  assert.equal(adminView(card({ balance: 1250 }), new Date(START)).balance, 1250);
  assert.equal(view.pack, true);
  assert.equal(view.sessionsLeft, 3);
  assert.equal(publicView(card()).pack, false);
  const later = new Date(START + 400 * DAY);
  assert.equal(adminView(card(), new Date(START)).status, "issued");
  assert.equal(adminView(card(), later).status, "expired");
  assert.equal(adminView(card({ status: "redeemed" }), later).status, "redeemed");
  const staff = adminView(card({ sessionsTotal: 3, sessionsUsed: 1 }), new Date(START));
  assert.equal(staff.recipientName, "Marta");
  assert.equal(staff.sessionsLeft, 2);
  assert.equal("recipientEmail" in staff, false);
  assert.equal("message" in staff, false);
});

test("booking links lock the item when the card names one", () => {
  assert.equal(bookingPath(card()), "/reserve?gift=ABCD-EFGH-JKMN");
  assert.equal(bookingPath(card(), "https://shop.example.com/en"), "https://shop.example.com/en/reserve?gift=ABCD-EFGH-JKMN");
  assert.equal(bookingPath(card({ itemSlug: "example-service-2", minutes: 60 }), "/es"), "/es/reserve?item=example-service-2&minutes=60&locked=true&gift=ABCD-EFGH-JKMN");
  assert.equal(bookingPath(card({ itemSlug: "example-service-2" })), "/reserve?item=example-service-2&locked=true&gift=ABCD-EFGH-JKMN");
});

test("the service needs a store, codes and payments in one currency, and creates its indexes", async () => {
  const records = createStore();
  const codes = createCodes();
  const payments = createPayments();
  assert.throws(() => createGiftCards({ records, codes, payments: undefined as never }), TypeError);
  assert.throws(() => createGiftCards({ records: {} as never, codes, payments }), TypeError);
  assert.throws(() => createGiftCards({ records, codes: { normalise: () => null } as never, payments }), TypeError);
  assert.throws(() => createGiftCards({ records, codes, payments, currency: "USD" }), /differs/);
  assert.doesNotThrow(() => createGiftCards({ records, codes, payments: { createCheckout: payments.createCheckout }, currency: "EUR" }));
  const currencyless = { createCheckout: payments.createCheckout, createSheetPayment: payments.createSheetPayment };
  assert.throws(() => createGiftCards({ records, codes, payments: currencyless, currency: "eur" }), RangeError);
  assert.throws(() => createGiftCards({ records, codes, payments, settings: { validityDays: 0 } }), RangeError);
  const giftCards = createGiftCards({ records, codes, payments: currencyless, currency: "GBP" });
  assert.equal(giftCards.currency, "GBP");
  await giftCards.ensureIndexes();
  const indexes = await records.collection(GIFT_CARDS_COLLECTION).listIndexes();
  assert.deepEqual(indexes.map((index) => index.key), [{ code: 1 }, { checkoutId: 1 }, { status: 1 }, { expiresAt: 1 }, { senderEmail: 1 }, { recipientEmail: 1 }]);
  assert.deepEqual(indexes.filter((index) => index.unique).map((index) => Object.keys(index.key)[0]), ["code", "checkoutId"]);
  assert.deepEqual((await records.collection(PURCHASES_COLLECTION).listIndexes()).map((index) => index.key), [{ senderEmail: 1 }, { createdAt: -1 }]);
});

test("checkout keeps the purchase, then sends one line item, the sender as customer and the purchase's id as metadata", async () => {
  const { giftCards, payments, records } = shop();
  assert.deepEqual(await giftCards.checkout({ ...buyer, amount: 10 }, urls), { ok: false, code: "INVALID_AMOUNT" });
  assert.equal(payments.requests.length, 0);
  assert.equal(await records.collection(PURCHASES_COLLECTION).countDocuments({}), 0);
  const started = await giftCards.checkout({ ...buyer, senderEmail: " Pablo@Example.com ", amount: 5000, message: "" }, urls);
  assert.ok(started.ok && started.kind === "checkout");
  assert.equal(started.checkout.url, `/simulated-checkout?id=${started.checkout.id}`);
  const [request] = payments.requests;
  assert.deepEqual(request.lineItems, [{ name: "Gift card", description: "Gift for Marta from Pablo", amount: 5000, quantity: 1 }]);
  assert.equal(request.customerEmail, "pablo@example.com");
  assert.equal(request.language, "en");
  assert.equal(request.successUrl, urls.successUrl);
  assert.equal(request.expiresAt, undefined);
  assert.deepEqual(request.metadata, { kind: "gift", purchaseId: started.id });
  const kept = await records.collection(PURCHASES_COLLECTION).findOne({ _id: started.id });
  assert.deepEqual({ ...kept, _id: "x" }, {
    _id: "x", kind: "amount", amount: 5000, itemName: "", itemSlug: null, minutes: null, ...buyer, message: "", promotionId: null, discountPercent: null,
    sessionsTotal: 1, token: started.token, status: "pending", currency: "EUR", payment: "checkout", checkoutId: started.checkout.id,
    createdAt: new Date(START), expiresAt: new Date(START + DAY), paidAt: null,
  });
  await giftCards.checkout({ ...buyer, kind: "item", itemName: "Example service 2", itemSlug: "example-service-2", amount: 8000 }, urls, { productName: "Example Shop gift card" });
  assert.equal(payments.requests[1].lineItems[0].name, "Example Shop gift card");
  await giftCards.checkout({ ...buyer, kind: "item", itemName: "Example service 2", itemSlug: "example-service-2" }, urls, { pack: { promotionId: "p1", packSize: 3, discountPercent: 10, price: 21600 } });
  assert.deepEqual(payments.requests[2].lineItems[0], { name: "3 x Example service 2", description: "3 x Example service 2 (10% off)", amount: 21600, quantity: 1 });
  await assert.rejects(giftCards.checkout({ ...buyer, amount: 5000 }, {} as never), TypeError);
  await assert.rejects(giftCards.checkout({ ...buyer, amount: 5000 }, { kind: "sheet" } as never), TypeError);
  // A payment that could not start leaves no purchase behind.
  const failing = shop({ fail: "NOT_CONFIGURED" });
  assert.deepEqual(await failing.giftCards.checkout({ ...buyer, amount: 5000 }, urls), { ok: false, code: "CHECKOUT_FAILED", reason: "NOT_CONFIGURED", message: "the payments double refused" });
  assert.deepEqual(await failing.giftCards.checkout({ ...buyer, amount: 5000 }, sheet), { ok: false, code: "CHECKOUT_FAILED", reason: "NOT_CONFIGURED", message: "the payments double refused" });
  assert.equal(await failing.records.collection(PURCHASES_COLLECTION).countDocuments({}), 0);
});

test("an app's payment sheet: a sheet payment for the purchase in the SDK's API version, which does not expire", async () => {
  const { giftCards, payments, records, advance } = shop({ sequence: ["KQ7M-3TXA-HP9C"] });
  const started = await giftCards.checkout({ ...buyer, amount: 5000 }, sheet);
  assert.ok(started.ok && started.kind === "sheet");
  assert.deepEqual(started.sheet, { id: "pi_test_1", clientSecret: "pi_test_1_secret", customer: "cus_test_1", ephemeralKey: "ek_test_1" });
  assert.equal(payments.requests.length, 0);
  assert.deepEqual(payments.sheetRequests, [{
    lineItems: [{ name: "Gift card", description: "Gift for Marta from Pablo", amount: 5000, quantity: 1 }], customerEmail: "pablo@example.com",
    metadata: { kind: "gift", purchaseId: started.id }, ephemeralKeyVersion: "2020-08-27",
  }]);
  const kept = await records.collection(PURCHASES_COLLECTION).findOne({ _id: started.id });
  assert.deepEqual([kept?.payment, kept?.checkoutId, kept?.expiresAt], ["sheet", "pi_test_1", null]);
  advance(30 * DAY);
  assert.equal((await giftCards.purchase(started.id, started.token))?.purchase.status, "pending");
  const fulfilled = await giftCards.fulfil(payments.simulated.complete("pi_test_1")!);
  assert.ok(fulfilled.ok && fulfilled.created);
  assert.equal(fulfilled.card.paymentReference, "pi_test_1");
  assert.equal(fulfilled.card.checkoutId, "pi_test_1");
  const read = await giftCards.purchase(started.id, started.token);
  assert.deepEqual([read?.purchase.status, read?.cards.map((issued) => issued.code)], ["paid", ["KQ7M-3TXA-HP9C"]]);
});

test("a purchase is read by its id and token: pending, then paid with its card, or expired when its checkout ends unpaid", async () => {
  const { giftCards, payments, advance } = shop({ sequence: ["KQ7M-3TXA-HP9C"] });
  const started = await giftCards.checkout({ ...buyer, amount: 5000 }, urls);
  assert.ok(started.ok);
  const pending = await giftCards.purchase(started.id, started.token);
  assert.deepEqual([pending?.purchase.status, pending?.cards, pending?.purchase.expiresAt], ["pending", [], new Date(START + DAY)]);
  for (const [id, token] of [[started.id, "wrong"], ["missing", started.token], [started.id, ""], [42, started.token], [started.id, "t".repeat(201)]]) {
    assert.equal(await giftCards.purchase(id, token), null, `${id} ${token}`);
  }
  advance(60_000);
  assert.ok((await giftCards.fulfil(payments.simulated.complete(paymentOf(started))!)).ok);
  const paid = await giftCards.purchase(started.id, started.token);
  assert.equal(paid?.purchase.status, "paid");
  assert.deepEqual(paid?.purchase.paidAt, new Date(START + 60_000));
  assert.deepEqual(paid?.cards.map((issued) => [issued.code, issued.balance]), [["KQ7M-3TXA-HP9C", 5000]]);
  const late = await giftCards.checkout({ ...buyer, amount: 6000 }, urls);
  assert.ok(late.ok);
  advance(DAY);
  assert.equal((await giftCards.purchase(late.id, late.token))?.purchase.status, "pending");
  advance(1);
  assert.equal((await giftCards.purchase(late.id, late.token))?.purchase.status, "expired");
  // A payment that still arrives issues the card: the money was taken.
  const issued = await giftCards.fulfil(payments.simulated.complete(paymentOf(late))!);
  assert.ok(issued.ok && issued.created);
  assert.equal((await giftCards.purchase(late.id, late.token))?.purchase.status, "paid");
});

test("the purchases and cards of an address, for the customer's wallet: as bought or received, newest first", async () => {
  const { giftCards, payments, advance } = shop();
  const forMarta = await giftCards.checkout({ ...buyer, recipientEmail: "Marta@Example.com", amount: 5000 }, urls);
  assert.ok((await giftCards.fulfil(payments.simulated.complete(paymentOf(forMarta))!)).ok);
  advance(60_000);
  const pack = await giftCards.checkout({ senderName: "Pablo", senderEmail: "PABLO@example.com", itemName: "Example service 2", itemSlug: "example-service-2", minutes: 60 }, sheet,
    { pack: { promotionId: "p1", packSize: 3, discountPercent: 10, price: 21600 } });
  assert.ok((await giftCards.fulfil(payments.simulated.complete(paymentOf(pack))!)).ok);
  advance(60_000);
  const unpaid = await giftCards.checkout({ ...buyer, amount: 7000 }, urls);
  assert.ok(unpaid.ok && pack.ok && forMarta.ok);
  const given = await giftCards.issueFree({ ...buyer, senderEmail: "shop@example.com", amount: 4000 });
  assert.ok(given.ok);
  const bought = await giftCards.purchasesByEmail(" pablo@EXAMPLE.com");
  assert.deepEqual(bought.map((record) => [record.purchase._id, record.purchase.status, record.cards.length]), [[unpaid.id, "pending", 0], [pack.id, "paid", 1], [forMarta.id, "paid", 1]]);
  assert.deepEqual((await giftCards.cardsByEmail("pablo@example.com")).map((issued) => issued.kind), ["item", "amount"]);
  assert.deepEqual((await giftCards.cardsByEmail("marta@example.com")).map((issued) => [issued.issuedBy, issued.amount]), [["admin", 4000], ["payment", 5000]]);
  assert.deepEqual(await giftCards.purchasesByEmail("marta@example.com"), []);
  assert.deepEqual(await giftCards.cardsByEmail("nobody@example.com"), []);
  assert.deepEqual(await giftCards.cardsByEmail("not an address"), []);
  assert.deepEqual(await giftCards.purchasesByEmail(null), []);
});

test("fulfilment issues one card per checkout, however often the webhook comes", async () => {
  const { giftCards, payments, records } = shop({ sequence: ["KQ7M-3TXA-HP9C"] });
  const started = await giftCards.checkout({ ...buyer, kind: "item", itemName: "Example service 1", itemSlug: "example-service-1", minutes: 60, amount: 7000 }, urls);
  assert.ok(started.ok);
  const unpaid = (await payments.checkout(paymentOf(started)))!;
  assert.deepEqual(await giftCards.fulfil(unpaid), { ok: false, code: "NOT_PAID" });
  assert.deepEqual(await giftCards.fulfil({ ...unpaid, paid: true, metadata: { kind: "reservation" } }), { ok: false, code: "NOT_GIFT" });
  assert.deepEqual(await giftCards.fulfil({ ...unpaid, paid: true, metadata: {} }), { ok: false, code: "NOT_GIFT" });
  // A payment of another amount or currency issues nothing.
  assert.deepEqual(await giftCards.fulfil({ ...unpaid, paid: true, amountTotal: 100 }), { ok: false, code: "PAYMENT_MISMATCH" });
  assert.deepEqual(await giftCards.fulfil({ ...unpaid, paid: true, currency: "GBP" }), { ok: false, code: "PAYMENT_MISMATCH" });
  const paid = (await payments.simulated.complete(paymentOf(started)))!;
  const deliveries = await Promise.all([giftCards.fulfil(paid), giftCards.fulfil(paid), giftCards.fulfil(paid)]);
  assert.ok(deliveries.every((delivery) => delivery.ok));
  assert.equal(deliveries.filter((delivery) => delivery.ok && delivery.created).length, 1);
  assert.equal(await records.collection(GIFT_CARDS_COLLECTION).countDocuments({}), 1);
  const later = await giftCards.fulfil(paid);
  assert.ok(later.ok && !later.created);
  const issued = later.card;
  assert.equal(issued.code, "KQ7M-3TXA-HP9C");
  assert.deepEqual({ ...issued, _id: "x" }, {
    _id: "x", code: "KQ7M-3TXA-HP9C", kind: "item", amount: 7000, currency: "EUR", itemName: "Example service 1", itemSlug: "example-service-1", minutes: 60,
    ...buyer, status: "issued", checkoutId: paymentOf(started), paymentReference: paid.paymentReference, issuedBy: "payment", issuedAt: new Date(START),
    redeemedAt: null, expiresAt: new Date(START + 365 * DAY), promotionId: null, discountPercent: null, sessionsTotal: 1, sessionsUsed: 0, balance: null,
  });
  assert.deepEqual(await giftCards.fulfil({ ...paid, id: "cs_forged", metadata: { kind: "gift", cardKind: "amount", amount: "5000" } }), { ok: false, code: "INVALID_METADATA" });
  assert.deepEqual(await giftCards.fulfil({ ...paid, id: "cs_bad", metadata: { kind: "gift", purchaseId: "missing" } }), { ok: false, code: "INVALID_METADATA" });
  await assert.rejects(giftCards.fulfil({ ...paid, id: "" }), TypeError);
});

test("a fulfilled card keeps what the buyer paid even when the bounds changed since; a pack keeps its sessions", async () => {
  const { giftCards, payments, records, now } = shop();
  const started = await giftCards.checkout({ ...buyer, amount: 45000 }, urls);
  assert.ok(started.ok);
  const narrower = createGiftCards({ records, codes: createCodes({ seed: 9 }), payments, now, settings: { maximumAmount: 10000 } });
  const fulfilled = await narrower.fulfil((await payments.simulated.complete(paymentOf(started)))!);
  assert.ok(fulfilled.ok);
  assert.equal(fulfilled.card.amount, 45000);
  const pack = await giftCards.checkout({ senderName: "Pablo", senderEmail: "pablo@example.com", itemName: "Example service 2", itemSlug: "example-service-2", minutes: 60 }, urls,
    { pack: { promotionId: "p1", packSize: 5, discountPercent: 20, price: 32000 } });
  assert.ok(pack.ok);
  const packed = await giftCards.fulfil((await payments.simulated.complete(paymentOf(pack)))!);
  assert.ok(packed.ok);
  assert.equal(packed.card.promotionId, "p1");
  assert.equal(packed.card.sessionsTotal, 5);
  assert.equal(packed.card.discountPercent, 20);
  assert.equal(packed.card.amount, 32000);
  assert.equal(packed.card.recipientName, "Pablo");
  assert.equal(packed.card.message, "");
  assert.equal(giftCards.cardValue(packed.card, basket), 8000);
});

test("free cards from the shop take a new code when theirs is taken", async () => {
  const { giftCards, codes } = shop({ sequence: ["AAAA-BBBB-CCCC", "AAAA-BBBB-CCCC"] });
  const first = await giftCards.issueFree({ ...buyer, amount: 5000 });
  assert.ok(first.ok);
  assert.equal(first.card.code, "AAAA-BBBB-CCCC");
  assert.equal(first.card.checkoutId, "admin-AAAA-BBBB-CCCC");
  assert.equal(first.card.issuedBy, "admin");
  assert.equal(first.card.paymentReference, null);
  const second = await giftCards.issueFree({ ...buyer, kind: "item", itemName: "Example service 2", itemSlug: "example-service-2", amount: 8000 });
  assert.ok(second.ok);
  assert.notEqual(second.card.code, "AAAA-BBBB-CCCC");
  assert.deepEqual(codes.generated, ["AAAA-BBBB-CCCC", "AAAA-BBBB-CCCC", second.card.code]);
  // Three taken codes in a row: the store's duplicate key error reaches the caller.
  codes.queue.push("AAAA-BBBB-CCCC", "AAAA-BBBB-CCCC", "AAAA-BBBB-CCCC");
  await assert.rejects(giftCards.issueFree({ ...buyer, amount: 5000 }), (error: unknown) => (error as { code?: string }).code === "duplicate-key");
  assert.deepEqual(await giftCards.issueFree({ ...buyer, recipientEmail: "", amount: 5000 }), { ok: false, code: "MISSING_FIELDS" });
});

test("lookup, validate and usable read typed codes", async () => {
  const { giftCards, advance } = shop({ sequence: ["KQ7M-3TXA-HP9C"] });
  const issued = await giftCards.issueFree({ ...buyer, amount: 5000 });
  assert.ok(issued.ok);
  assert.equal((await giftCards.lookup(" kq7m 3txa hp9c "))?._id, issued.card._id);
  assert.equal(await giftCards.lookup("kq7m3txahp9"), null);
  assert.equal(await giftCards.lookup(undefined), null);
  const valid = await giftCards.validate("KQ7M3TXAHP9C");
  assert.ok(valid.valid);
  assert.equal(valid.amount, 5000);
  assert.equal("senderEmail" in valid, false);
  assert.deepEqual(await giftCards.validate("ZZZZ-ZZZZ-ZZZZ"), { valid: false, reason: "not_found" });
  const usable = await giftCards.usable("kq7m-3txa-hp9c");
  assert.ok(usable.ok);
  assert.equal(usable.sessionsLeft, 1);
  advance(366 * DAY);
  assert.deepEqual(await giftCards.validate("KQ7M-3TXA-HP9C"), { valid: false, reason: "expired" });
  assert.deepEqual(await giftCards.usable("KQ7M-3TXA-HP9C"), { ok: false, reason: "expired" });
});

test("redeem uses one session at a time and never more than the card has", async () => {
  const { giftCards, payments, advance } = shop();
  const pack = await giftCards.checkout({ senderName: "Pablo", senderEmail: "pablo@example.com", itemName: "Example service 2", itemSlug: "example-service-2" }, urls,
    { pack: { promotionId: "p1", packSize: 3, discountPercent: 10, price: 21600 } });
  assert.ok(pack.ok);
  const fulfilled = await giftCards.fulfil((await payments.simulated.complete(paymentOf(pack)))!);
  assert.ok(fulfilled.ok);
  const code = fulfilled.card.code;
  assert.deepEqual(await giftCards.redeem(code.toLowerCase()), { ok: true, sessionsUsed: 1, sessionsTotal: 3, fullyRedeemed: false, taken: null, balance: null });
  assert.deepEqual(await giftCards.redeem(code, { amount: 1000 }), { ok: false, status: 400, code: "INVALID_AMOUNT" });
  const raced = await Promise.all([giftCards.redeem(code), giftCards.redeem(code), giftCards.redeem(code), giftCards.redeem(code)]);
  assert.deepEqual(raced.filter((result) => result.ok).map((result) => result.ok && result.sessionsUsed).sort(), [2, 3]);
  const refused = raced.filter((result) => !result.ok);
  assert.equal(refused.length, 2);
  assert.ok(refused.every((result) => !result.ok && result.status === 409 && result.code === "REDEEMED"));
  const stored = await giftCards.lookup(code);
  assert.equal(stored?.status, "redeemed");
  assert.equal(stored?.sessionsUsed, 3);
  assert.ok(stored?.redeemedAt instanceof Date);
  assert.deepEqual(await giftCards.redeem("not a code"), { ok: false, status: 404, code: "NOT_FOUND" });
  const single = await giftCards.issueFree({ ...buyer, amount: 5000 });
  assert.ok(single.ok);
  advance(366 * DAY);
  assert.deepEqual(await giftCards.redeem(single.card.code), { ok: false, status: 410, code: "EXPIRED", expiresAt: single.card.expiresAt });
});

test("an amount card keeps a balance: staff take part of it, never more than is left, and the last of it uses the card up", async () => {
  const { giftCards, advance } = shop();
  const issued = await giftCards.issueFree({ ...buyer, amount: 5000 });
  assert.ok(issued.ok);
  const code = issued.card.code;
  assert.equal(issued.card.balance, 5000);
  for (const amount of [0, -5, 12.5, Number.NaN, 2147483648]) {
    assert.deepEqual(await giftCards.redeem(code, { amount }), { ok: false, status: 400, code: "INVALID_AMOUNT" }, String(amount));
  }
  assert.deepEqual(await giftCards.redeem(code, { amount: 1250 }), { ok: true, sessionsUsed: 0, sessionsTotal: 1, fullyRedeemed: false, taken: 1250, balance: 3750 });
  assert.deepEqual(await giftCards.redeem(code, { amount: 4000 }), { ok: false, status: 409, code: "INSUFFICIENT_BALANCE", balance: 3750 });
  const card = await giftCards.lookup(code);
  assert.deepEqual([card?.status, card?.balance, card?.redeemedAt], ["issued", 3750, null]);
  assert.equal(cardValue(card!, basket), 3750);
  assert.deepEqual(await giftCards.validate(code), { valid: true, ...publicView(card!) });
  // Concurrent takes are each checked against the balance they find, so together they never take more than is left.
  const raced = await Promise.all([1000, 1000, 1000, 1000].map((amount) => giftCards.redeem(code, { amount })));
  assert.deepEqual(raced.flatMap((result) => (result.ok ? [result.balance] : [])).sort(), [1750, 2750, 750]);
  assert.deepEqual(raced.filter((result) => !result.ok), [{ ok: false, status: 409, code: "INSUFFICIENT_BALANCE", balance: 750 }]);
  // Without an amount, staff take all that is left, as one use spent an amount card before.
  advance(60_000);
  assert.deepEqual(await giftCards.redeem(code), { ok: true, sessionsUsed: 1, sessionsTotal: 1, fullyRedeemed: true, taken: 750, balance: 0 });
  const spent = await giftCards.lookup(code);
  assert.deepEqual([spent?.status, spent?.balance, spent?.redeemedAt], ["redeemed", 0, new Date(START + 60_000)]);
  assert.deepEqual(await giftCards.redeem(code, { amount: 100 }), { ok: false, status: 409, code: "REDEEMED", redeemedAt: new Date(START + 60_000) });
  assert.equal(await giftCards.consume(code), false);
  // A late cancellation forfeits what is left of an amount card.
  const other = await giftCards.issueFree({ ...buyer, amount: 3000 });
  assert.ok(other.ok);
  assert.ok((await giftCards.redeem(other.card.code, { amount: 500 })).ok);
  assert.equal(await giftCards.consume(other.card.code), true);
  assert.deepEqual([(await giftCards.lookup(other.card.code))?.balance, (await giftCards.lookup(other.card.code))?.status], [0, "redeemed"]);
});

test("a late cancellation consumes a session, even of an expired card", async () => {
  const { giftCards, advance } = shop();
  const issued = await giftCards.issueFree({ ...buyer, kind: "item", itemName: "Example service 2", itemSlug: "example-service-2", amount: 8000 });
  assert.ok(issued.ok);
  advance(400 * DAY);
  assert.equal(await giftCards.consume(issued.card.code), true);
  const stored = await giftCards.lookup(issued.card.code);
  assert.equal(stored?.status, "redeemed");
  assert.equal(await giftCards.consume(issued.card.code), false);
  assert.equal(await giftCards.consume("ZZZZ-ZZZZ-ZZZZ"), false);
});

test("cards move with the records store's export and import (migration.json), indexes and dates included", async () => {
  const { giftCards, records, payments, now } = shop({ sequence: ["KQ7M-3TXA-HP9C"] });
  const issued = await giftCards.issueFree({ ...buyer, amount: 5000 });
  assert.ok(issued.ok);
  const started = await giftCards.checkout({ ...buyer, amount: 6000 }, urls);
  assert.ok(started.ok);
  const paid = payments.simulated.complete(paymentOf(started))!;
  assert.ok((await giftCards.fulfil(paid)).ok);
  const pending = await giftCards.checkout({ ...buyer, amount: 7000 }, sheet);
  assert.ok(pending.ok);
  const exported = records.exportAll();
  const lines = exported.trim().split("\n").map((line) => JSON.parse(line));
  const documents = (collection: string) => lines.filter((line) => line.collection === collection && line.document).map((line) => line.document);
  assert.equal(documents(GIFT_CARDS_COLLECTION).length, 2);
  assert.ok(documents(GIFT_CARDS_COLLECTION).some((document) => document.expiresAt.$date === new Date(START + 365 * DAY).toISOString()));
  // Every exported card and purchase has exactly the fields of its declared document schema, dates in their export form.
  const schema = (name: string) => JSON.parse(readFileSync(new URL(`../interfaces/${name}.schema.json`, import.meta.url), "utf8"));
  for (const document of documents(GIFT_CARDS_COLLECTION)) {
    assert.deepEqual(Object.keys(document).sort(), [...schema("gift-card").required].sort());
    for (const field of ["issuedAt", "expiresAt"]) assert.match(document[field].$date, /^\d{4}-\d\d-\d\dT/);
  }
  assert.equal(documents(PURCHASES_COLLECTION).length, 2);
  for (const document of documents(PURCHASES_COLLECTION)) {
    assert.deepEqual(Object.keys(document).sort(), [...schema("gift-card-purchase").required].sort());
    assert.match(document.createdAt.$date, /^\d{4}-\d\d-\d\dT/);
  }
  const moved = createStore({ now });
  assert.deepEqual(moved.importAll(exported), { collections: 2, records: 4 });
  const after = createGiftCards({ records: moved, codes: createCodes({ seed: 4 }), payments, now });
  const found = await after.lookup("KQ7M-3TXA-HP9C");
  assert.ok(found?.expiresAt instanceof Date);
  assert.equal(found?.amount, 5000);
  const repeated = await after.fulfil(paid);
  assert.ok(repeated.ok && !repeated.created);
  assert.equal((await after.purchase(pending.id, pending.token))?.purchase.status, "pending");
  await assert.rejects(moved.collection(GIFT_CARDS_COLLECTION).insertOne({ code: "KQ7M-3TXA-HP9C", checkoutId: "x" }), (error: unknown) => (error as { code?: string }).code === "duplicate-key");
});

test("the example sells an Example service 1 card and the recipient books with it", async () => {
  const records = createStore();
  const payments = createPayments();
  const result = await giveService({ records, codes: createCodes({ seed: 21 }), payments, complete: payments.simulated.complete });
  assert.match(result.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal(result.link, `https://shop.example.com/en/reserve?item=example-service-1&minutes=60&locked=true&gift=${result.code}`);
  assert.equal(result.usable, true);
  assert.equal(result.covers, 7000);
  assert.deepEqual([result.purchase, result.cards], ["paid", [result.code]]);
});
