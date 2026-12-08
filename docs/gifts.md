# Gift cards and top-ups

On Android the drawer has a row, Gift cards and top-ups, after Dollar wallet. It opens a sheet, and the
sheet's Continue opens Bitrefill's own site in the browser. The person picks a gift card or a phone
top-up there and pays the order's Lightning invoice, which comes back to the wallet through the
`lightning:` link the app already takes to Send's review. Nothing is paid without that review. The
Figma frames are Screens > "Gift cards · Android" (G1 to G3, variation A), and the icon is
Components > icon/gift.

## What the sheet says, before the tap that leaves

- Bitrefill is a third-party store and opens in the browser.
- Voltz earns nothing from the purchase.
- If a Lightning order fails, the money does not come back to this wallet on its own, and any refund
  is with Bitrefill, at its support address. Bitrefill's own reference lists Lightning as "Cannot
  refund" (<https://docs.bitrefill.com/docs/refunds>), so where a refund goes is settled with
  Bitrefill.

The sheet stays open with an error when no browser takes the page, and closes once one does.

## Rules the tests hold

- **The URL carries nothing.** `GIFTS_URL` in `src/wallet/gifts.ts` is `https://www.bitrefill.com/`,
  with no query and no fragment, so no referral, affiliate code or utm tag earns Voltz a commission
  (`docs/principles.md`, rule 3). The page picks its language and country by itself.
  `__tests__/gifts.test.tsx` parses the URL, asserts the address the sheet opens as written, and
  holds `bitrefill.com` to that one file.
- **Android only.** The App Store lets an app sell a digital gift card only through in-app purchase
  (guideline 3.1.1), and the iOS build already leaves Buy out. `giftsOffered()` gates the row and the
  sheet, and `__tests__/drawerContent.test.tsx` renders the drawer on both platforms.
- **Nothing is paid, stored or read on the way.** `gifts.ts` imports only `react-native`, and
  `GiftsSheet` imports no wallet module but `gifts.ts`, so no file, no setting and no SDK call is
  reached from the row. The payment is Send's: `__tests__/sendReviewFlow.test.tsx` hands an invoice
  in by a link and checks that only the press pays it.
- **No line speaks of a delivery.** The app sees the invoice it pays, never the order.

## Measured, and not yet

Measured on 08/12/2026 in a desktop browser: the store's checkout asks for an email to deliver the
order and needs no account, and the product page lists Lightning among the ways to pay. Not yet
measured on a phone: the checkout's button that opens a wallet through `lightning:`, and a refund to
the wallet's own on-chain address.
