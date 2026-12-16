import { cardValue, checkPurchase, installedSettings, normaliseEmail, publicView, settingsFrom, usability } from "../web/rules.ts";
import type { BasketLine, GiftCard, GiftCardSettings, PackOffer, PublicGiftCard, Purchase, PurchaseCode, UnusableReason } from "../web/rules.ts";

export const GIFT_CARDS_COLLECTION = "giftCards";
export const PURCHASES_COLLECTION = "giftCardPurchases";

// The parts of the records store, the voucher codes and the payments client that the service uses.
type Filter = Record<string, unknown>;
type Update = { $set?: Record<string, unknown>; $inc?: Record<string, number> };
type FindOptions = { sort?: Record<string, 1 | -1> };
type Collection<T> = {
  insertOne(doc: Record<string, unknown>): Promise<{ insertedId: string }>;
  findOne(filter?: Filter): Promise<T | null>;
  find(filter?: Filter, options?: FindOptions): Promise<T[]>;
  updateOne(filter: Filter, update: Update): Promise<unknown>;
  findOneAndUpdate(filter: Filter, update: Update, options?: { returnDocument?: "before" | "after" }): Promise<T | null>;
  deleteOne(filter: Filter): Promise<unknown>;
  createIndexes(indexes: Array<{ key: Record<string, 1 | -1>; unique?: boolean }>): Promise<void>;
};
export type RecordsLike = { collection(name: string): unknown };
export type VoucherCodesLike = {
  normalise(text: unknown): string | null;
  withRetry<T>(attempt: (code: string) => Promise<T>, isCollision: (error: unknown) => boolean, attempts?: number): Promise<T>;
};
type LineItem = { name: string; description?: string; amount: number; quantity?: number };
export type CheckoutRequest = {
  lineItems: LineItem[]; customerEmail?: string; language?: string; metadata: Record<string, string>; successUrl: string; cancelUrl: string; expiresAt?: Date;
};
export type SheetRequest = { lineItems: LineItem[]; customerEmail?: string; metadata: Record<string, string>; ephemeralKeyVersion: string };
export type SheetPayment = { id: string; clientSecret: string; customer: string; ephemeralKey: string };
export type CheckoutSummary = {
  id: string; paid: boolean; amountTotal: number; currency: string; metadata: Record<string, string>;
  paymentReference: string | null; customerEmail: string | null;
};
type PaymentFailure = { ok: false; code: string; message: string };
export type PaymentsLike = {
  readonly currency?: string;
  createCheckout(request: CheckoutRequest): Promise<{ ok: true; id: string; url: string } | PaymentFailure>;
};
export type NativePaymentsLike = {
  createSheetPayment(request: SheetRequest): Promise<({ ok: true } & SheetPayment) | PaymentFailure>;
};

export type GiftCardsDeps = {
  records: RecordsLike; codes: VoucherCodesLike; payments: PaymentsLike; currency?: string; now?: () => Date; settings?: Partial<GiftCardSettings>;
  nativePayments?: NativePaymentsLike;
  newToken?: () => string;
};
// How the buyer pays: the provider's checkout page, or an app's payment sheet in the app SDK's Stripe API version.
export type PaymentChoice = { kind: "checkout"; successUrl: string; cancelUrl: string } | { kind: "sheet"; ephemeralKeyVersion: string };
export type CheckoutOptions = { productName?: string; description?: string; pack?: PackOffer };
export type CheckoutResult =
  | { ok: true; kind: "checkout"; id: string; token: string; checkout: { id: string; url: string } }
  | { ok: true; kind: "sheet"; id: string; token: string; sheet: SheetPayment }
  | { ok: false; code: PurchaseCode }
  | { ok: false; code: "CHECKOUT_FAILED"; reason: string; message: string };

// A purchase as the giftCardPurchases collection keeps it: what is bought, from the checkout until the card is issued.
export type PurchaseStatus = "pending" | "paid";
export type GiftCardPurchase = Purchase & {
  _id: string;
  token: string;
  status: PurchaseStatus;
  currency: string;
  payment: "checkout" | "sheet";
  checkoutId: string | null;
  createdAt: Date;
  expiresAt: Date | null;
  paidAt: Date | null;
};
// A purchase as it stands now: expired once a pending checkout has passed its end. The cards are those its payment issued.
export type PurchaseState = PurchaseStatus | "expired";
export type PurchaseView = Omit<GiftCardPurchase, "status"> & { status: PurchaseState };
export type PurchaseRecord = { purchase: PurchaseView; cards: GiftCard[] };

export type FulfilResult =
  | { ok: true; card: GiftCard; created: boolean }
  | { ok: false; code: "NOT_GIFT" | "NOT_PAID" | "INVALID_METADATA" | "PAYMENT_MISMATCH" };
export type RedeemOptions = { amount?: number };
export type RedeemResult =
  | { ok: true; sessionsUsed: number; sessionsTotal: number; fullyRedeemed: boolean; taken: number | null; balance: number | null }
  | { ok: false; status: 400; code: "INVALID_AMOUNT" }
  | { ok: false; status: 404; code: "NOT_FOUND" }
  | { ok: false; status: 409; code: "INSUFFICIENT_BALANCE"; balance: number }
  | { ok: false; status: 410; code: "EXPIRED"; expiresAt: Date }
  | { ok: false; status: 409; code: "REDEEMED"; redeemedAt: Date | null };
export type ValidateResult = ({ valid: true } & PublicGiftCard) | { valid: false; reason: UnusableReason };
export type UsableResult = { ok: true; card: GiftCard; sessionsLeft: number } | { ok: false; reason: UnusableReason };

export type GiftCards = {
  ensureIndexes(): Promise<void>;
  checkout(input: unknown, payment: PaymentChoice, options?: CheckoutOptions): Promise<CheckoutResult>;
  fulfil(summary: CheckoutSummary): Promise<FulfilResult>;
  purchase(id: unknown, token: unknown): Promise<PurchaseRecord | null>;
  purchasesByEmail(email: unknown): Promise<PurchaseRecord[]>;
  cardsByEmail(email: unknown): Promise<GiftCard[]>;
  issueFree(input: unknown): Promise<{ ok: true; card: GiftCard } | { ok: false; code: PurchaseCode }>;
  lookup(code: unknown): Promise<GiftCard | null>;
  validate(code: unknown): Promise<ValidateResult>;
  usable(code: unknown): Promise<UsableResult>;
  redeem(code: unknown, options?: RedeemOptions): Promise<RedeemResult>;
  consume(code: unknown): Promise<boolean>;
  cardValue(card: GiftCard, lines: readonly BasketLine[]): number;
  readonly settings: GiftCardSettings;
  readonly currency: string;
};

const DAY = 24 * 60 * 60 * 1000;
// A checkout given no end lasts 24 hours (com.clodhub/payments CheckoutRequest.expiresAt).
const CHECKOUT_LIFETIME = DAY;
const LARGEST = 2147483647;
const isDuplicateKey = (error: unknown) => typeof error === "object" && error !== null && (error as { code?: unknown }).code === "duplicate-key";
const secret = (value: unknown) => (typeof value === "string" && value !== "" && value.length <= 200 ? value : null);

const productName = (purchase: Purchase) =>
  purchase.promotionId ? `${purchase.sessionsTotal} x ${purchase.itemName}` : purchase.kind === "item" ? `Gift card: ${purchase.itemName}` : "Gift card";
const lineDescription = (purchase: Purchase) =>
  purchase.promotionId ? `${purchase.sessionsTotal} x ${purchase.itemName} (${purchase.discountPercent}% off)` : `Gift for ${purchase.recipientName} from ${purchase.senderName}`;

function checkPayment(payment: PaymentChoice): void {
  const ok = payment?.kind === "checkout" ? typeof payment.successUrl === "string" && typeof payment.cancelUrl === "string"
    : payment?.kind === "sheet" && typeof payment.ephemeralKeyVersion === "string" && payment.ephemeralKeyVersion !== "";
  if (!ok) throw new TypeError("checkout needs a payment: {kind: checkout, successUrl, cancelUrl} or {kind: sheet, ephemeralKeyVersion}");
}

export function createGiftCards(deps: GiftCardsDeps): GiftCards {
  if (typeof deps?.records?.collection !== "function") throw new TypeError("createGiftCards needs records: a records store");
  if (typeof deps.codes?.normalise !== "function" || typeof deps.codes?.withRetry !== "function") {
    throw new TypeError("createGiftCards needs codes: the voucher-codes component's VoucherCodes");
  }
  if (typeof deps.payments?.createCheckout !== "function") {
    throw new TypeError("createGiftCards needs hosted payments with createCheckout");
  }
  const currency = deps.currency ?? deps.payments.currency;
  if (typeof currency !== "string" || !/^[A-Z]{3}$/.test(currency)) throw new RangeError("currency is an ISO 4217 code in upper case, such as EUR");
  if (deps.payments.currency !== undefined && deps.payments.currency !== currency) {
    throw new RangeError(`currency ${currency} differs from the payments client's ${deps.payments.currency}`);
  }
  const replaced = Object.fromEntries(Object.entries(deps.settings ?? {}).filter(([, value]) => value !== undefined));
  const settings = Object.freeze(settingsFrom({ ...installedSettings(), ...replaced }));
  const now = deps.now ?? (() => new Date());
  const newToken = deps.newToken ?? (() => crypto.randomUUID());
  const { codes, payments } = deps;
  const cards = deps.records.collection(GIFT_CARDS_COLLECTION) as Collection<GiftCard>;
  const purchases = deps.records.collection(PURCHASES_COLLECTION) as Collection<GiftCardPurchase>;

  // The unique indexes on code and checkoutId keep issuing correct, so they exist before the first card is written.
  let indexed: Promise<void> | null = null;
  function ensureIndexes(): Promise<void> {
    indexed ??= Promise.all([
      cards.createIndexes([
        { key: { code: 1 }, unique: true }, { key: { checkoutId: 1 }, unique: true }, { key: { status: 1 } }, { key: { expiresAt: 1 } },
        { key: { senderEmail: 1 } }, { key: { recipientEmail: 1 } },
      ]),
      purchases.createIndexes([{ key: { senderEmail: 1 } }, { key: { createdAt: -1 } }]),
    ]).then(() => undefined, (error: unknown) => {
      indexed = null;
      throw error;
    });
    return indexed;
  }

  // A new card under a fresh code; for a paid checkout a second insert finds the first card instead (the unique checkoutId).
  async function issue(purchase: Purchase, origin: { issuedBy: "payment" | "admin"; checkoutId: string | null; paymentReference: string | null; currency: string }) {
    await ensureIndexes();
    const issuedAt = now();
    return codes.withRetry(async (code) => {
      const card: Omit<GiftCard, "_id"> = {
        code, kind: purchase.kind, amount: purchase.amount, currency: origin.currency, itemName: purchase.itemName, itemSlug: purchase.itemSlug,
        minutes: purchase.minutes, recipientName: purchase.recipientName, recipientEmail: purchase.recipientEmail,
        senderName: purchase.senderName, senderEmail: purchase.senderEmail, message: purchase.message, language: purchase.language,
        status: "issued", checkoutId: origin.checkoutId ?? `admin-${code}`, paymentReference: origin.paymentReference,
        issuedBy: origin.issuedBy, issuedAt, redeemedAt: null, expiresAt: new Date(issuedAt.getTime() + settings.validityDays * DAY),
        promotionId: purchase.promotionId, discountPercent: purchase.discountPercent, sessionsTotal: purchase.sessionsTotal, sessionsUsed: 0,
        balance: purchase.kind === "amount" ? purchase.amount : null,
      };
      try {
        const { insertedId } = await cards.insertOne(card);
        return { card: { _id: insertedId, ...card }, created: true };
      } catch (error) {
        if (isDuplicateKey(error) && origin.checkoutId !== null) {
          const first = await cards.findOne({ checkoutId: origin.checkoutId });
          if (first) return { card: first, created: false };
        }
        throw error;
      }
    }, isDuplicateKey);
  }

  async function lookup(code: unknown): Promise<GiftCard | null> {
    const stored = codes.normalise(code);
    return stored === null ? null : cards.findOne({ code: stored });
  }

  const viewOf = (purchase: GiftCardPurchase): PurchaseView => ({
    ...purchase,
    status: purchase.status === "pending" && purchase.expiresAt !== null && now().getTime() > purchase.expiresAt.getTime() ? "expired" : purchase.status,
  });

  // Purchases with the cards their payments issued, read in one query.
  async function withCards(found: GiftCardPurchase[]): Promise<PurchaseRecord[]> {
    const ids = found.flatMap((purchase) => (purchase.checkoutId === null ? [] : [purchase.checkoutId]));
    const issued = ids.length ? await cards.find({ checkoutId: { $in: ids } }) : [];
    return found.map((purchase) => ({ purchase: viewOf(purchase), cards: issued.filter((card) => card.checkoutId === purchase.checkoutId) }));
  }

  // One use with a compare-and-set, so concurrent uses never take more than the card has: a session of an item card or pack;
  // of an amount card the amount asked for, or all that is left.
  async function use(code: unknown, honourExpiry: boolean, amount?: number) {
    const stored = codes.normalise(code);
    if (stored === null) return { outcome: "not_found" as const };
    for (;;) {
      const card = await cards.findOne({ code: stored });
      if (!card) return { outcome: "not_found" as const };
      if (amount !== undefined && card.kind !== "amount") return { outcome: "invalid_amount" as const };
      if (honourExpiry && now().getTime() > card.expiresAt.getTime()) return { outcome: "expired" as const, card };
      if (card.status === "redeemed" || card.sessionsUsed >= card.sessionsTotal) return { outcome: "redeemed" as const, card };
      if (card.kind === "amount") {
        const left = card.balance ?? 0;
        const taken = amount ?? left;
        if (taken > left) return { outcome: "insufficient" as const, card, balance: left };
        const balance = left - taken;
        const fullyRedeemed = balance === 0;
        const claimed = await cards.findOneAndUpdate(
          { _id: card._id, status: "issued", balance: left },
          { $set: fullyRedeemed ? { balance, sessionsUsed: card.sessionsTotal, status: "redeemed", redeemedAt: now() } : { balance } },
        );
        if (claimed) return { outcome: "used" as const, card, sessionsUsed: fullyRedeemed ? card.sessionsTotal : card.sessionsUsed, fullyRedeemed, taken, balance };
        continue;
      }
      const sessionsUsed = card.sessionsUsed + 1;
      const fullyRedeemed = sessionsUsed >= card.sessionsTotal;
      const claimed = await cards.findOneAndUpdate(
        { _id: card._id, status: "issued", sessionsUsed: card.sessionsUsed },
        { $set: fullyRedeemed ? { sessionsUsed, status: "redeemed", redeemedAt: now() } : { sessionsUsed } },
      );
      if (claimed) return { outcome: "used" as const, card, sessionsUsed, fullyRedeemed, taken: null, balance: null };
    }
  }

  return {
    ensureIndexes,

    async checkout(input, payment, options = {}) {
      checkPayment(payment);
      const checked = checkPurchase(input, settings, options.pack, true);
      if (!checked.ok) return checked;
      const purchase = checked.purchase;
      await ensureIndexes();
      const token = newToken();
      if (typeof token !== "string" || token === "") throw new RangeError("newToken gives non-empty text");
      const createdAt = now();
      const doc: Omit<GiftCardPurchase, "_id"> = {
        ...purchase, token, status: "pending", currency, payment: payment.kind, checkoutId: null, createdAt,
        expiresAt: payment.kind === "checkout" ? new Date(createdAt.getTime() + CHECKOUT_LIFETIME) : null, paidAt: null,
      };
      const { insertedId: id } = await purchases.insertOne(doc);
      const lineItems = [{ name: options.productName ?? productName(purchase), description: options.description ?? lineDescription(purchase), amount: purchase.amount, quantity: 1 }];
      const metadata = { kind: "gift", purchaseId: id };
      let result: CheckoutResult;
      try {
        if (payment.kind === "checkout") {
          const started = await payments.createCheckout({
            lineItems, customerEmail: purchase.senderEmail, language: purchase.language, metadata, successUrl: payment.successUrl, cancelUrl: payment.cancelUrl,
          });
          result = started.ok
            ? { ok: true, kind: "checkout", id, token, checkout: { id: started.id, url: started.url } }
            : { ok: false, code: "CHECKOUT_FAILED", reason: started.code, message: started.message };
        } else {
          const started = deps.nativePayments
            ? await deps.nativePayments.createSheetPayment({ lineItems, customerEmail: purchase.senderEmail, metadata, ephemeralKeyVersion: payment.ephemeralKeyVersion })
            : { ok: false as const, code: "NOT_CONFIGURED", message: "Native payments are not connected" };
          result = started.ok
            ? { ok: true, kind: "sheet", id, token, sheet: { id: started.id, clientSecret: started.clientSecret, customer: started.customer, ephemeralKey: started.ephemeralKey } }
            : { ok: false, code: "CHECKOUT_FAILED", reason: started.code, message: started.message };
        }
      } catch (error) {
        result = { ok: false, code: "CHECKOUT_FAILED", reason: "PROVIDER_ERROR", message: String(error) };
      }
      // Nothing was bought: the purchase goes.
      if (!result.ok) {
        await purchases.deleteOne({ _id: id });
        return result;
      }
      await purchases.updateOne({ _id: id }, { $set: { checkoutId: result.kind === "checkout" ? result.checkout.id : result.sheet.id } });
      return result;
    },

    async fulfil(summary) {
      if (summary?.metadata?.kind !== "gift") return { ok: false, code: "NOT_GIFT" };
      if (typeof summary.id !== "string" || summary.id === "") throw new TypeError("a checkout summary has an id");
      if (summary.paid !== true) return { ok: false, code: "NOT_PAID" };
      const purchaseId = secret(summary.metadata.purchaseId);
      const purchase = purchaseId === null ? null : await purchases.findOne({ _id: purchaseId });
      if (!purchase) return { ok: false, code: "INVALID_METADATA" };
      const markPaid = () => purchases.updateOne({ _id: purchase._id, status: "pending" }, { $set: { status: "paid", paidAt: now(), checkoutId: summary.id } });
      const first = await cards.findOne({ checkoutId: summary.id });
      if (first) {
        await markPaid();
        return { ok: true, card: first, created: false };
      }
      if (summary.amountTotal !== purchase.amount || summary.currency !== purchase.currency) return { ok: false, code: "PAYMENT_MISMATCH" };
      const issued = await issue(purchase, { issuedBy: "payment", checkoutId: summary.id, paymentReference: summary.paymentReference ?? null, currency: purchase.currency });
      await markPaid();
      return { ok: true, card: issued.card, created: issued.created };
    },

    async purchase(id, token) {
      const key = secret(id);
      const given = secret(token);
      if (key === null || given === null) return null;
      const found = await purchases.findOne({ _id: key, token: given });
      return found ? (await withCards([found]))[0] : null;
    },

    async purchasesByEmail(email) {
      const address = normaliseEmail(email);
      if (address === null) return [];
      return withCards(await purchases.find({ senderEmail: address }, { sort: { createdAt: -1, _id: -1 } }));
    },

    async cardsByEmail(email) {
      const address = normaliseEmail(email);
      if (address === null) return [];
      return cards.find({ $or: [{ recipientEmail: address }, { senderEmail: address }] }, { sort: { issuedAt: -1, _id: -1 } });
    },

    async issueFree(input) {
      const checked = checkPurchase(input, settings, undefined, true);
      if (!checked.ok) return checked;
      const issued = await issue(checked.purchase, { issuedBy: "admin", checkoutId: null, paymentReference: null, currency });
      return { ok: true, card: issued.card };
    },

    lookup,

    async validate(code) {
      const card = await lookup(code);
      const check = usability(card, now());
      return check.ok && card ? { valid: true, ...publicView(card) } : { valid: false, reason: check.ok ? "not_found" : check.reason };
    },

    async usable(code) {
      const card = await lookup(code);
      const check = usability(card, now());
      return check.ok && card ? { ok: true, card, sessionsLeft: check.sessionsLeft } : { ok: false, reason: check.ok ? "not_found" : check.reason };
    },

    async redeem(code, options = {}) {
      const amount = options?.amount;
      if (amount !== undefined && (!Number.isInteger(amount) || amount < 1 || amount > LARGEST)) return { ok: false, status: 400, code: "INVALID_AMOUNT" };
      const result = await use(code, true, amount);
      if (result.outcome === "not_found") return { ok: false, status: 404, code: "NOT_FOUND" };
      if (result.outcome === "invalid_amount") return { ok: false, status: 400, code: "INVALID_AMOUNT" };
      if (result.outcome === "expired") return { ok: false, status: 410, code: "EXPIRED", expiresAt: result.card.expiresAt };
      if (result.outcome === "redeemed") return { ok: false, status: 409, code: "REDEEMED", redeemedAt: result.card.redeemedAt };
      if (result.outcome === "insufficient") return { ok: false, status: 409, code: "INSUFFICIENT_BALANCE", balance: result.balance };
      return {
        ok: true, sessionsUsed: result.sessionsUsed, sessionsTotal: result.card.sessionsTotal, fullyRedeemed: result.fullyRedeemed,
        taken: result.taken, balance: result.balance,
      };
    },

    async consume(code) {
      return (await use(code, false)).outcome === "used";
    },

    cardValue,
    settings,
    currency,
  };
}
