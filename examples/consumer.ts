import { bookingPath, cardValue, createGiftCards } from "../implementation/server/index.ts";
import type { CheckoutSummary, PaymentsLike, RecordsLike, VoucherCodesLike } from "../implementation/server/index.ts";

// The gift card pages of Example Shop: a buyer pays for an Example service 1 card, the payment's webhook issues the card,
// and the recipient books with it. `complete` stands for the payment provider calling the webhook.
export async function giveService(deps: {
  records: RecordsLike;
  codes: VoucherCodesLike;
  payments: PaymentsLike;
  complete: (checkoutId: string) => CheckoutSummary | null;
}) {
  const giftCards = createGiftCards({ records: deps.records, codes: deps.codes, payments: deps.payments });
  await giftCards.ensureIndexes();
  const started = await giftCards.checkout(
    {
      kind: "item", itemName: "Example service 1", itemSlug: "example-service-1", minutes: 60, amount: 7000,
      recipientName: "Marta", recipientEmail: "marta@example.com", senderName: "Pablo", senderEmail: "pablo@example.com",
      message: "Happy birthday", language: "en",
    },
    { kind: "checkout", successUrl: "https://shop.example.com/en/gift-cards/success?checkout={CHECKOUT_ID}", cancelUrl: "https://shop.example.com/en/gift-cards" },
  );
  if (!started.ok || started.kind !== "checkout") throw new Error(`checkout refused: ${started.ok ? started.kind : started.code}`);
  const summary = deps.complete(started.checkout.id);
  if (!summary) throw new Error("no such checkout");
  const fulfilled = await giftCards.fulfil(summary);
  if (!fulfilled.ok) throw new Error(`not fulfilled: ${fulfilled.code}`);
  const card = fulfilled.card;
  const link = bookingPath(card, "https://shop.example.com/en");
  const usable = await giftCards.usable(card.code.toLowerCase());
  const covers = cardValue(card, [{ itemSlug: "example-service-1", itemName: "Example service 1", price: 7000 }]);
  // Pablo keeps the purchase's id and token: it shows the card once paid.
  const bought = await giftCards.purchase(started.id, started.token);
  return { code: card.code, link, usable: usable.ok, covers, purchase: bought?.purchase.status, cards: bought?.cards.map((issued) => issued.code) };
}
