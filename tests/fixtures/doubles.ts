// Doubles of the voucher codes and of a payments client (classes/payments-class/payments.json), so the tests need no other component.
import type { CheckoutRequest, CheckoutSummary, SheetRequest } from "../../implementation/server/index.ts";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function createCodes(options: { seed?: number; sequence?: string[] } = {}) {
  let x = options.seed ?? 1;
  const queue = [...(options.sequence ?? [])];
  const int = (bound: number) => {
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    return (x >>> 0) % bound;
  };
  const generated: string[] = [];
  const generate = () => {
    const code = queue.shift() ?? Array.from({ length: 3 }, () => Array.from({ length: 4 }, () => ALPHABET[int(32)]).join("")).join("-");
    generated.push(code);
    return code;
  };
  const normalise = (text: unknown): string | null => {
    if (typeof text !== "string") return null;
    const compact = text.toUpperCase().replace(/[\s-]+/g, "");
    if (compact.length !== 12 || [...compact].some((character) => !ALPHABET.includes(character))) return null;
    return compact.match(/.{4}/g)!.join("-");
  };
  return {
    queue,
    generated,
    generate,
    normalise,
    async withRetry<T>(attempt: (code: string) => Promise<T>, isCollision: (error: unknown) => boolean, attempts = 3): Promise<T> {
      for (let tried = 1; ; tried++) {
        try {
          return await attempt(generate());
        } catch (error) {
          if (tried >= attempts || !isCollision(error)) throw error;
        }
      }
    },
  };
}

export function createPayments(options: { currency?: string; fail?: string } = {}) {
  const currency = options.currency ?? "EUR";
  const checkouts = new Map<string, CheckoutSummary>();
  const requests: CheckoutRequest[] = [];
  const sheetRequests: SheetRequest[] = [];
  let next = 0;
  const keep = (id: string, request: { lineItems: CheckoutRequest["lineItems"]; metadata: Record<string, string>; customerEmail?: string }) => {
    const amountTotal = request.lineItems.reduce((sum, item) => sum + item.amount * (item.quantity ?? 1), 0);
    checkouts.set(id, { id, paid: false, amountTotal, currency, metadata: { ...request.metadata }, paymentReference: null, customerEmail: request.customerEmail ?? null });
  };
  return {
    mode: "simulated" as const,
    currency,
    requests,
    sheetRequests,
    async createCheckout(request: CheckoutRequest) {
      requests.push(structuredClone(request));
      if (options.fail) return { ok: false as const, code: options.fail, message: "the payments double refused" };
      const id = `cs_test_${++next}`;
      keep(id, request);
      return { ok: true as const, id, url: `/simulated-checkout?id=${id}` };
    },
    // A sheet payment is named by its payment's id, which is also what a refund names.
    async createSheetPayment(request: SheetRequest) {
      sheetRequests.push(structuredClone(request));
      if (options.fail) return { ok: false as const, code: options.fail, message: "the payments double refused" };
      const id = `pi_test_${++next}`;
      keep(id, request);
      return { ok: true as const, id, clientSecret: `${id}_secret`, customer: `cus_test_${next}`, ephemeralKey: `ek_test_${next}` };
    },
    async checkout(id: string): Promise<CheckoutSummary | null> {
      const found = checkouts.get(id);
      return found ? structuredClone(found) : null;
    },
    simulated: {
      // Returns the summary itself, not a promise, as a payments client's simulated.complete does.
      complete(id: string): CheckoutSummary | null {
        const found = checkouts.get(id);
        if (!found) return null;
        found.paid = true;
        found.paymentReference = id.startsWith("pi_") ? id : `pi_test_${id.slice("cs_test_".length)}`;
        return structuredClone(found);
      },
    },
  };
}
