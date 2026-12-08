# Buying with Pix on Satsfaction's page

Buy, on Android only, lists two providers: Satsfaction, which takes Pix in Brazil, and MoonPay, which
takes cards. A phone whose region is Brazil sees Satsfaction first, and both stay listed anywhere. Each
card says that the purchase and its support are that provider's, before the tap that leaves the app.
The Figma frames are Screens > "Buy · Satsfaction variations" (variation A) and the card is
Components > OnRampCard.

The subtitle says the Voltz charges nothing, which holds for Satsfaction because the Voltz is its
partner in wallet mode with a partner fee of zero: Satsfaction adds nothing for the Voltz to the price,
and the Voltz receives nothing from a purchase.

## What the wallet does

1. Reads the connected wallet's Spark address through `receiverFreeOfExit`, the gate every receive
   meets, so a wallet with a live or unreadable exit plan opens nothing.
2. Signs, with the identity key and `compact: true`, the one statement
   `satsfaction-widget:v1:<partner id>:<asset or *>:spark:<address in lowercase>:<Unix seconds>`.
   The SDK hashes the UTF-8 bytes with SHA-256 once and answers `r || s` in hex, 128 characters,
   with a low S. This was measured on SDK 0.29.0 with a test wallet on the SDK's Node build, and on
   the app's React Native binding in an Android build, whose link checked against the address key
   while the same signature over the next second did not. The suite holds the format with a throwaway key
   (`__tests__/satsfactionWidget.test.ts`), so it names no wallet.
3. Opens `https://compra.satsfaction.app/#v=1&p=..&n=spark&to=..&ts=..[&lang=..]&sig=..` in a Custom
   Tab (`specs/NativeVoltzBrowser.ts`), with no `a`: the page offers what Satsfaction sells right now
   among Bitcoin, USDB and DePix on Spark, which the app cannot know without asking.

The statement is checked against the template before the SDK is asked, and `sparkSignMessage`, the
signer of the gateway's and the LNURL server's requests, refuses anything under the prefix. A signature
the SDK says a key other than the one the address carries made is refused.

## What the wallet never does

It never calls Satsfaction's API, never reads an order or its state, never registers a webhook or a
return URL with a parameter, and never sees a document, an amount or a Pix code. The money arrives as
any Spark receive does, and only the SDK says it arrived.

## The way back

The page's "back to Voltz" button is `https://www.usevoltz.app/open`, which Satsfaction lists in the
Voltz's configuration, never in the link. It is an App Link verified by
`https://www.usevoltz.app/.well-known/assetlinks.json` (the www host, never the apex, which serves the
LNURL server), on one fixed path with no data, so it brings the app forward and opens nothing in it.

## Switch

`SATSFACTION_PARTNER_ID` in `src/config.ts` holds the public partner id Satsfaction assigned the Voltz,
`wp_igs4y6apbk994yb0`. Set to null, it takes Satsfaction off Buy, which then lists MoonPay alone. A debug
build may take a stand-in from `SATSFACTION_PARTNER_ID_DEV` in `.env`. A release build never uses it, and the
release workflow refuses a `.env` that sets it. Satsfaction keeps the rest of the partner's configuration on
its side (assets, return URL, limits), so the wallet holds nothing more than the id.

## The line before leaving

Satsfaction's card names its support, `suporte@satsfaction.app` (`buy.leavingAt`), and MoonPay's card says
the purchase and its support are MoonPay's (`buy.leaving`). With the address the line stays on the card's
two lines in all 24 languages, measured in Figma at 322 and 280 wide; Italian, Russian, Turkish, Japanese
and Korean took a shorter wording for it.
