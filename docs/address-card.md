# Address card

Share on the Voltz address screen offers the address in two forms, for a social bio, a status or
a chat: a square PNG card, and text alone. Breez's receive screen guide
([uxguide_receive](https://sdk-doc-spark.breez.technology/guide/uxguide_receive.html)) names Copy and
Share as the two main actions on an address; Copy stays the tap on the address, and Share sits under
the code as a secondary button, as on Receive.

## What the card holds

One `Svg` (`src/components/AddressCard.tsx`), so react-native-svg's `toDataURL` turns what the sheet
shows into the PNG: the Voltz wordmark in the brand orange whatever the wallet's accent, a line asking
to be paid in bitcoin, the QR on its white frame, and the address in the largest type that keeps it
on one line. It is laid out as a 360 point screen drawn at 3x, so every measure comes from
`src/theme.ts`, and it is square at 1080 pixels, so a status that crops to a square loses nothing.

Both lines of text go through `DrawnText`, since react-native-svg draws a text letter by letter and the
invite then comes out unjoined in Arabic and Urdu and open in Hindi. [receipt.md](receipt.md#how-a-line-is-drawn)
says how a line is drawn. The size of the address comes from `textWidth`, the receipts' estimate, which
counts an `m` or a `w` as a full em, so a name of wide letters stays inside the card.

The two platforms draw the PNG differently. Android maps the viewBox onto the bitmap `toDataURL` is
asked for (`SvgView.drawChildren`), so the preview the sheet shows is exported at 1080 pixels. iOS
maps it onto the view's own bounds whatever size it is asked for (`RNSVGSvgView drawToContext`), and
the size only sets the canvas, so a 280 point preview exported at 360 points leaves the card in the
top left of the PNG over a transparent band. On iOS the sheet therefore draws a second card under the
preview, at `cardExportSize()` in points (1080 divided by the screen scale), concealed
(`alpha.concealed`), out of reach of touch and out of the accessibility tree, and exports that one;
iOS renders it from its bounds, which take no account of the layer's opacity.

The code is the screen's code. `LnAddressScreen` draws `lnAddr.lnurl`, in capitals (`qrText`), through
react-native-qrcode-svg with no level, so at its default `M`, and `cardQrPath` in `src/wallet/addressCard.ts` draws the
modules of `qrcode`'s symbol for the same text at the same level. The card is not a nested `Svg`
holding the `QRCode` component: both platforms draw a nested `Svg` through their own size rules
(density on Android, a clip on the context on iOS), and a path in the card's own coordinates is the
primitive every other shape on it already uses. `__tests__/addressCard.test.tsx` reads the cells back
from the path and holds them to the symbol, and holds the library's default level.

The text that goes with the image carries the address, so an app that takes only text still gets it.

## When it is offered

- Only beside an address the screen shows as current: not while the read is in flight, failed or
  empty, not while the domain is frozen or a deletion mark holds the address.
- Only once the domain status read of the newest focus has answered. A frozen domain's address is not
  offered, and a read still in flight, or one that failed with nothing remembered (offline), leaves
  the status empty exactly as a wallet with no domain does, so the read says whether it answered
  (`unanswered` in `readDomainState`) and Share waits for that.
- Only for the address last read for the wallet that is connected now, since the newest focus,
  connect or move. The screen reads the address through the same ensure as a first open on every
  focus, on every connect that lands while it is in front (a refund taking a name back reconnects,
  `sparkRefreshTakenBackAddress`), and after the moves it runs itself: Use the shared domain, which
  ends with the name claimed again on the shared domain or with no name, and Transfer, whose claim on
  the target is the read. Each of these clears what Share can offer as it begins, and closes the sheet,
  and an answer counts only if nothing newer began and the same wallet is still connected. An empty
  answer leaves the address on screen, as it always has, and leaves Share off. A transfer's own
  connects read nothing, since an ensure on the target between its legs could register a name over
  the one being moved.
- Not while an emergency exit holds the wallet. The hold is read on every focus, as Receive reads it,
  and Share stays off until that read answers; it is read again at the press of Share and at each
  press that sends. A hold also takes the address card itself off the screen, with the line that says
  why.
- The sheet draws the address as it was when Share was pressed and sends that one. It closes when the
  screen's address changes or may no longer be handed out. Every press, Share's included, asks again
  that no exit holds the connected wallet and that the card is both the address on screen and the one
  last read for that wallet, and a press that finds otherwise opens or sends nothing.

## Payment link

A name on the shared domain, `usevoltz.app`, also has a payment page on the site at
`https://www.usevoltz.app/@<name>`, on www because the apex belongs to the LNURL server.
`payLinkFor` in `src/wallet/lnaddress.ts` builds it only for that exact domain and a name the username
rule takes, and never for a name that ends in a dot: linkifiers (Apple's data detector among them)
end a link before a final dot, so `/@alice.` would open `/@alice`, another name's page. That also
covers `.` and `..`, whose LUD-16 URL every URL parser turns into another path. A name on any other
domain, a customer's own included, has no link.

- The screen offers it as the first row of the address group, where a press copies it. The row
  shows only where the card does, is off while Share is, and asks Share's gate (`mayShare`) at the
  press, so a press it refuses copies nothing. Its value is the link without the scheme, on one line
  and cut in the middle, and keeps the www, since the apex answers 404 for it.
- The text that goes with the card, or alone, carries the link beside the address when there is one
  (`receive.lnShareMessageLink`), and the address alone otherwise.
- A change of name stops the old link with the old address. When the address has a link, the question
  before the change says so and asks to update both wherever they were shared
  (`receive.lnChangeWarningLink`); an address the screen could not read is warned about with any link
  it may have, and an address with no link keeps the text it had. The question offers no link for the
  new name, which the wallet does not own yet. Once the change lands, a line over the rows
  (`receive.lnChangedLink`) points at the row, which now carries the new link. The line shows only
  while the address on screen is the one the change registered, the card is offered and that address
  has a link; it is screen state, and any read that begins after it (a return to the screen, a
  reconnect, a move) drops it. A first name replaces nothing and draws no line.
- The app builds the link and never requests it.

## What leaves the device

Nothing goes through the network. The PNG is written to a file of its own for each share, `Caches/share/voltz-address-<time>-<n>.png`,
and leaves only through the system share sheet, to the app the person picks. Each share removes every
image the earlier ones left before it writes, address cards and payment receipts alike ([receipt.md](receipt.md)), so an app still holding the grant for an earlier URI
never reads a later card from it. The file of a print under way is no share's, and it stays. The app
itself never writes to the photo library; the person may save the card from the system sheet, and on
iOS that is Save Image, which is why `Info.plist` carries `NSPhotoLibraryAddUsageDescription`,
localized in every `InfoPlist.strings`, since iOS ends an app that adds to the library without it.
One text covers address cards and payment receipts, so it names neither.

- iOS: React Native's `Share` takes the file URL and the text. The file is removed once the sheet
  closes, whether it shared or failed. The promise stays pending when an activity is picked and then
  cancelled, so a return of the app to the front after it left also ends the wait, and the buttons come
  back; the file is then left to the next share's prune, since the picked app may still be reading it.
- Android: React Native's `Share` sends text alone, so `specs/NativeVoltzShare.ts`
  (`android/app/src/main/java/app/usevoltz/share/`) sends an `ACTION_SEND` through `shareFile(path,
  mime, text, title, subject)`, here with `image/png` and the text as `EXTRA_TEXT`. The module shares
  `image/png`, `text/csv` (the history export) and `application/pdf` (a receipt) and refuses any other
  type, since the intent's type picks the apps the chooser offers, and it adds `EXTRA_TEXT` and
  `EXTRA_SUBJECT`, which a mail app reads, only when they are not empty. The
  file goes through a content URI from `ShareFileProvider`, following
  [Sharing files](https://developer.android.com/training/secure-file-sharing). The provider is not
  exported, serves the cache's `share` folder and nothing else (`res/xml/share_paths.xml`), and the
  read grant rides on the intent with the URI in its `ClipData`, so only the chosen app can open the
  file. The chooser returns before that app reads it, so the file stays until the next share
  removes it; the app never puts it in a public folder.

A failure to draw (no answer from `toDataURL` within 5 s) or to share shows one line in the sheet and
leaves both buttons ready.

## Not measured yet

- The PNG on an iPhone in the hand. `toDataURL` at 1080 pixels was read on a simulator and on an Android
  emulator, in every language.
- Save Image from the iOS share sheet with the prompt in place.
- The Android chooser handing the image and the text to real apps, and which apps keep the text when
  an image is attached.
