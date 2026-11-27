// Gift card rules shared by the browser and the server: no imports beyond the settings template.
import { rawSettings } from "./settings.ts";

export type Money = number;
export type CardKind = "amount" | "item";
export type CardStatus = "issued" | "redeemed";

export type GiftCard = {
  _id: string;
  code: string;
  kind: CardKind;
  amount: Money;
  currency: string;
  itemName: string;
  itemSlug: string | null;
  minutes: number | null;
  recipientName: string;
  recipientEmail: string;
  senderName: string;
  senderEmail: string;
  message: string;
  language: string;
  status: CardStatus;
  checkoutId: string;
  paymentReference: string | null;
  issuedBy: "payment" | "admin";
  issuedAt: Date;
  redeemedAt: Date | null;
  expiresAt: Date;
  promotionId: string | null;
  discountPercent: number | null;
  sessionsTotal: number;
  sessionsUsed: number;
  // What is left on an amount card; null for an item card or pack, which keep sessions.
  balance: Money | null;
};

export type Purchase = Pick<GiftCard, "kind" | "amount" | "itemName" | "itemSlug" | "minutes" | "recipientName" | "recipientEmail" |
  "senderName" | "senderEmail" | "message" | "language" | "promotionId" | "discountPercent" | "sessionsTotal">;

// A promotion's pack of sessions of one service; the application prices it (the promotions component's packPrice).
export type PackOffer = { promotionId: string; packSize: number; discountPercent: number; price: Money };

export type GiftCardSettings = { minimumAmount: Money; maximumAmount: Money; validityDays: number };

export type PurchaseCode = "MISSING_FIELDS" | "INVALID_EMAIL" | "INVALID_AMOUNT" | "MISSING_ITEM" | "TOO_LONG";
export type PurchaseResult = { ok: true; purchase: Purchase } | { ok: false; code: PurchaseCode };

export type UnusableReason = "not_found" | "expired" | "redeemed";
export type Usability = { ok: true; sessionsLeft: number } | { ok: false; reason: UnusableReason };

export type BasketLine = { itemSlug: string; itemName: string; price?: Money };

export type PublicGiftCard = {
  code: string; kind: CardKind; amount: Money; currency: string; itemName: string; itemSlug: string | null; minutes: number | null;
  pack: boolean; sessionsTotal: number; sessionsLeft: number; balance: Money | null; expiresAt: Date;
};

export type AdminGiftCard = {
  code: string; kind: CardKind; amount: Money; currency: string; itemName: string; itemSlug: string | null; minutes: number | null;
  recipientName: string; senderName: string; status: CardStatus | "expired"; issuedBy: "payment" | "admin"; issuedAt: Date;
  redeemedAt: Date | null; expiresAt: Date; promotionId: string | null; sessionsTotal: number; sessionsUsed: number; sessionsLeft: number;
  balance: Money | null;
};

export const DEFAULT_SETTINGS: GiftCardSettings = Object.freeze({ minimumAmount: 3000, maximumAmount: 50000, validityDays: 365 });

export const LIMITS = Object.freeze({ name: 100, email: 254, message: 500, itemName: 200, itemSlug: 100, promotionId: 100 });

const LARGEST = 2147483647;

// A value still in its {{name}} form (the source, before installation renders it) takes the default.
const unrendered = (value: unknown) => typeof value === "string" && /^\{\{[A-Za-z][A-Za-z0-9_.-]*\}\}$/.test(value);

function whole(value: unknown): number | null {
  const number = typeof value === "string" && /^[0-9]{1,10}$/.test(value.trim()) ? Number(value.trim()) : value;
  return typeof number === "number" && Number.isInteger(number) ? number : null;
}

function setting(raw: unknown, fallback: number, name: string, low: number, high: number): number {
  const value = whole(raw === undefined || unrendered(raw) ? fallback : raw);
  if (value === null || value < low || value > high) throw new RangeError(`${name} is a whole number from ${low} to ${high}`);
  return value;
}

export function settingsFrom(raw: { minimumAmount?: unknown; maximumAmount?: unknown; validityDays?: unknown } = {}): GiftCardSettings {
  const minimumAmount = setting(raw.minimumAmount, DEFAULT_SETTINGS.minimumAmount, "minimumAmount", 1, LARGEST);
  const maximumAmount = setting(raw.maximumAmount, DEFAULT_SETTINGS.maximumAmount, "maximumAmount", 1, LARGEST);
  const validityDays = setting(raw.validityDays, DEFAULT_SETTINGS.validityDays, "validityDays", 1, 3650);
  if (maximumAmount < minimumAmount) throw new RangeError("maximumAmount is at least minimumAmount");
  return { minimumAmount, maximumAmount, validityDays };
}

export const installedSettings = (): GiftCardSettings => settingsFrom(rawSettings);

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

// An item card or pack matches by slug when it has one, else by name. Amount cards match nothing.
export function matchesItem(card: Pick<GiftCard, "kind" | "itemSlug" | "itemName">, line: { itemSlug?: string | null; itemName?: string | null }): boolean {
  if (card.kind !== "item") return false;
  if (card.itemSlug) return card.itemSlug === line.itemSlug;
  return card.itemName.trim() !== "" && typeof line.itemName === "string" && sameName(card.itemName, line.itemName);
}

// An amount card is worth what is left on it; an item card or pack the full price of the matching line, whatever was paid for it.
export function cardValue(card: Pick<GiftCard, "kind" | "balance" | "itemSlug" | "itemName">, lines: readonly BasketLine[]): Money {
  if (card.kind === "amount") return card.balance ?? 0;
  const match = lines.find((line) => matchesItem(card, line));
  return match && Number.isInteger(match.price) ? (match.price as number) : 0;
}

const time = (value: Date | string | number) => new Date(value).getTime();

export function usability(card: Pick<GiftCard, "status" | "expiresAt" | "sessionsTotal" | "sessionsUsed"> | null, now: Date): Usability {
  if (!card) return { ok: false, reason: "not_found" };
  if (now.getTime() > time(card.expiresAt)) return { ok: false, reason: "expired" };
  const sessionsLeft = card.sessionsTotal - card.sessionsUsed;
  if (card.status === "redeemed" || sessionsLeft < 1) return { ok: false, reason: "redeemed" };
  return { ok: true, sessionsLeft };
}

export function publicView(card: GiftCard): PublicGiftCard {
  return {
    code: card.code, kind: card.kind, amount: card.amount, currency: card.currency, itemName: card.itemName, itemSlug: card.itemSlug,
    minutes: card.minutes, pack: Boolean(card.promotionId), sessionsTotal: card.sessionsTotal,
    sessionsLeft: Math.max(0, card.sessionsTotal - card.sessionsUsed), balance: card.balance, expiresAt: card.expiresAt,
  };
}

export function adminView(card: GiftCard, now: Date): AdminGiftCard {
  const expired = card.status === "issued" && now.getTime() > time(card.expiresAt);
  return {
    code: card.code, kind: card.kind, amount: card.amount, currency: card.currency, itemName: card.itemName, itemSlug: card.itemSlug,
    minutes: card.minutes, recipientName: card.recipientName, senderName: card.senderName, status: expired ? "expired" : card.status,
    issuedBy: card.issuedBy, issuedAt: card.issuedAt, redeemedAt: card.redeemedAt, expiresAt: card.expiresAt, promotionId: card.promotionId,
    sessionsTotal: card.sessionsTotal, sessionsUsed: card.sessionsUsed, sessionsLeft: Math.max(0, card.sessionsTotal - card.sessionsUsed),
    balance: card.balance,
  };
}

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

export function isEmailAddress(value: string): boolean {
  return value.length <= LIMITS.email && /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(value);
}

// An address as cards and purchases keep it: trimmed and in lower case; null when it is not an address.
export function normaliseEmail(value: unknown): string | null {
  const email = text(value).toLowerCase();
  return isEmailAddress(email) ? email : null;
}

export function checkPack(pack: PackOffer): PackOffer {
  const field = (value: unknown, name: string, low: number, high: number) => {
    if (typeof value !== "number" || !Number.isInteger(value) || value < low || value > high) throw new RangeError(`pack.${name} is a whole number from ${low} to ${high}`);
    return value;
  };
  if (typeof pack?.promotionId !== "string" || pack.promotionId.trim() === "" || pack.promotionId.length > LIMITS.promotionId) {
    throw new RangeError(`pack.promotionId is text of 1 to ${LIMITS.promotionId} characters`);
  }
  return {
    promotionId: pack.promotionId.trim(), packSize: field(pack.packSize, "packSize", 1, 1000),
    discountPercent: field(pack.discountPercent, "discountPercent", 0, 100), price: field(pack.price, "price", 1, LARGEST),
  };
}

// The checks of validatePurchase; `bounded` false skips the amount bounds (a fulfilled checkout was already checked).
export function checkPurchase(input: unknown, settings: GiftCardSettings, pack: PackOffer | undefined, bounded: boolean): PurchaseResult {
  const fail = (code: PurchaseCode): PurchaseResult => ({ ok: false, code });
  if (typeof input !== "object" || input === null || Array.isArray(input)) return fail("MISSING_FIELDS");
  const raw = input as Record<string, unknown>;
  const offer = pack === undefined ? undefined : checkPack(pack);
  const senderName = text(raw.senderName);
  const senderEmail = text(raw.senderEmail).toLowerCase();
  // A pack is bought for oneself: the recipient defaults to the sender.
  const recipientName = text(raw.recipientName) || (offer ? senderName : "");
  const recipientEmail = text(raw.recipientEmail).toLowerCase() || (offer ? senderEmail : "");
  if (!senderName || !senderEmail || !recipientName || !recipientEmail) return fail("MISSING_FIELDS");
  if (!isEmailAddress(senderEmail) || !isEmailAddress(recipientEmail)) return fail("INVALID_EMAIL");
  const kind: CardKind = offer || raw.kind === "item" ? "item" : "amount";
  const itemName = kind === "item" ? text(raw.itemName) : "";
  const itemSlug = kind === "item" ? text(raw.itemSlug) || null : null;
  if (kind === "item" && (!itemName || (offer && !itemSlug))) return fail("MISSING_ITEM");
  const amount = offer ? offer.price : whole(raw.amount);
  if (amount === null || amount < 1 || amount > LARGEST || (bounded && !offer && (amount < settings.minimumAmount || amount > settings.maximumAmount))) {
    return fail("INVALID_AMOUNT");
  }
  const message = text(raw.message);
  if (senderName.length > LIMITS.name || recipientName.length > LIMITS.name || message.length > LIMITS.message ||
    itemName.length > LIMITS.itemName || (itemSlug ?? "").length > LIMITS.itemSlug) return fail("TOO_LONG");
  const minutes = kind === "item" ? whole(raw.minutes) : null;
  const language = text(raw.language);
  return {
    ok: true,
    purchase: {
      kind, amount, itemName, itemSlug, minutes: minutes !== null && minutes >= 1 && minutes <= 1440 ? minutes : null,
      recipientName, recipientEmail, senderName, senderEmail, message,
      language: /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(language) ? language : "en",
      promotionId: offer?.promotionId ?? null, discountPercent: offer?.discountPercent ?? null, sessionsTotal: offer?.packSize ?? 1,
    },
  };
}

export function validatePurchase(input: unknown, settings: GiftCardSettings = installedSettings(), pack?: PackOffer): PurchaseResult {
  return checkPurchase(input, settings, pack, true);
}

// The booking link of the card's emails: the item locked when the card names one.
export function bookingPath(card: Pick<GiftCard, "code" | "itemSlug" | "minutes">, prefix = ""): string {
  const gift = `gift=${encodeURIComponent(card.code)}`;
  if (!card.itemSlug) return `${prefix}/reserve?${gift}`;
  const minutes = card.minutes ? `&minutes=${card.minutes}` : "";
  return `${prefix}/reserve?item=${encodeURIComponent(card.itemSlug)}${minutes}&locked=true&${gift}`;
}
