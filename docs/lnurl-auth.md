# Signing in to a site (LNURL-auth)

A site that offers "sign in with Lightning" shows a QR code or opens a `keyauth:` link. The wallet
reads it, shows the site's domain, and on one tap signs the site's challenge with a key made for that
domain. No email and no password, and nothing of Voltz takes part: the call goes from the device to
the site.

## Standards

- [LUD-04](https://github.com/lnurl/luds/blob/luds/04.md): the request carries `tag=login`, a 32 byte
  `k1` and an optional `action` (`register`, `login`, `link`, `auth`). The wallet makes no request
  before the person confirms, shows the domain taken from the LNURL itself, and then calls the URL
  with `sig` and `key`.
- [LUD-05](https://github.com/lnurl/luds/blob/luds/05.md): one linking key per domain, derived from
  a hashing key at `m/138'/0`. Another subdomain is another key and another account.
- [LUD-17](https://github.com/lnurl/luds/blob/luds/17.md): `keyauth://` or `keyauth:` in place of
  `https://`.

## Where it lives

- `src/wallet/lnurlAuth.ts`: the action's verb, the `xn--` test, and `isLnurlAuthText`, which reads a
  `keyauth:` link or a bech32 LNURL on the device and says whether its query has `tag=login`.
- `src/wallet/spark.ts`: `sparkParseLnurlAuth` reads the request through the SDK's `parse`, which
  asks the site nothing for a `tag=login` URL (`resolve_lnurl` in the SDK's input parser), and keeps
  it behind a handle with the connection it came from. `sparkLnurlAuth` spends the handle and calls
  the SDK's `lnurlAuth` once.
- `src/screens/LoginScreen.tsx` and `src/components/SignInTarget.tsx`: the screen.
- Scan and Send send a sign-in to `Login` (`navigation.replace`), and a `keyauth:` or
  `lightning:LNURL1...` link opened on the phone goes there directly (`RootNavigator`, through the
  same hold as every link, so it waits for the PIN). Both schemes are registered in `Info.plist` and
  in the manifest.

## Rules the code holds

- **Nothing is signed before the tap**, on a screen that showed the domain. The read signs nothing.
- **The domain is the SDK's `domain`**, the URL's host in lower case and ASCII, drawn whole. A label
  that starts with `xn--` adds a warning, since an encoded name can imitate another.
- **The wallet that signs is the connection the read came from.** A tap after the connection changed
  throws `SparkSignerMoved` before the SDK is called, and the screen reads again. A connection that
  lands while the screen waits for the tap reads again too. The wallet is named only when there are
  several, since each is another account on the site.
- **Signed in only on `Ok`.** `ErrorStatus` reads as refused. Any exception from the SDK's call, a
  network error included, reads as `unconfirmed`: the request may have reached the site, so the screen
  says it could not confirm and sends the person to check the site or ask for a new code. The site's
  own reason is never shown.
- **A request that names no site is no request.** A URL without `tag=login` is fetched, and a body
  holding only `k1` deserializes as a sign-in whose `domain` and `url` the SDK never fills; the read
  refuses it, and the screen says the code could not be read.
- **One read signs once.** The handle is spent before the call, and the screen latches the first tap,
  since two taps can land before the render that disables the button.
- **An emergency exit does not hold a sign-in.** The SDK's `lnurl_auth` uses only its signer and one
  call to the site (`sdk/lnurl/mod.rs` at 0.29.0), and moves nothing, so neither the spend nor the
  receive hold applies. Send, which an exit shuts, hands a sign-in on before its own hold.
- **Success waits out a short floor** (`SIGNED_IN_SETTLE_MS`, 1.6 s from the tap, as Phoenix does): a
  site updates its own page a moment after it answers, so the browser shows the person signed in by the
  time the wallet says so. A refusal or an unconfirmed call is said at once.
- **Once the call is out, Done is the one way out.** The back button and the swipe are gone from then
  on, Android's back does what Done does, and the screen cannot be removed at all while the call is
  out. An answer that is not a sign-in drops the request line and the check under the domain.
- **Each code is its own screen** (`loginRouteId` as the route's `getId`), and the screen keys its flow
  on the code, so a second link never inherits the first site's tap, handle or answer.
- Nothing is stored: no list of sites, no remembered consent.

## The key

The SDK derives the linking key relative to the master key it gives its signer, which is the Spark
identity's `m/8797555'/<account>'/0'`, not the BIP32 root that LUD-05 names. The same words and
passphrase give the same key on any device running this app, so a restored wallet meets the same
account on the site. Other wallets derive from the root, so the same words in another wallet are a
different account. Help text never says the sign-in works in any wallet. A passphrase is another
wallet, and another account.
